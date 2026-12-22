// One run of a bot setup: checks each step, applies the open ones in order, writes the receipt after
// each step and stops at the first failure.
import { join } from 'node:path';
import { type Clock, LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import { redactToken } from '../../../engine/services/errors.mts';
import type { TgBotInfo } from '../../../engine/services/types.mts';
import type { SetupChat } from './chat.mts';
import { FLOOD_WAIT_LIMIT_S, SetupStop } from './owner-link.mts';
import { readReceipt, type ReceiptSteps, sameUsername, SETUP_STEPS, type SetupStepName, writeReceipt } from './receipt.mts';
import { ownedBots, type Step, type StepFacts, type StepRun, STEPS } from './steps.mts';
import { type SetupBot, STEP_CONFIG, type Wanted, wantedSteps } from './wanted.mts';

/** The waits for "too many attempts" of BotFather in one step. */
const FLOOD_RETRIES = 3;

/** The open owner account. */
export interface OwnerSession {
  chat: SetupChat;
  /** Replaces the media previews of the bot with the files at `paths`. */
  replacePreviews(username: string, paths: readonly string[]): Promise<void>;
  close(): Promise<void>;
}

export interface SetupRun {
  bot: SetupBot;
  /** The project root. */
  root: string;
  receiptFile: string;
  steps: readonly SetupStepName[];
  apply: boolean;
  /** The bot token that the env holds. */
  token: string | undefined;
  /** Connects the owner account. It runs once, before the first write. */
  open(): Promise<OwnerSession>;
  getMe(token: string): Promise<TgBotInfo>;
  /** Writes the token to the env file. */
  writeToken(token: string): Promise<void>;
  clock: Clock;
  say(line: string): void;
}

/** `skipped`: no value in config. `done`: set before. `open`: `--apply` sets it. `blocked`: something else comes first. */
export type RowState = 'skipped' | 'done' | 'open' | 'set' | 'blocked' | 'failed';

export interface SetupRow {
  step: SetupStepName;
  state: RowState;
  /** The wanted value. */
  value: string;
  /** What is known now, or why the step did not run. */
  known: string;
}

export interface SetupResult {
  rows: SetupRow[];
  /** The step that a next run starts from. */
  stoppedAt?: SetupStepName;
}

export const describeWanted = (want: Wanted | undefined): string =>
  want === undefined ? '' : [...Object.entries(want.values).map(([k, v]) => `${k} "${v}"`), ...Object.keys(want.files).map((f) => `file ${f}`)].join(', ');

/** `getMe` through the token, or null when no token answers as the bot. */
async function readMe({ bot, getMe, say }: SetupRun, token: string | undefined): Promise<TgBotInfo | null> {
  if (!token) return null;
  try {
    const me = await getMe(token);
    if (sameUsername(me.username, bot.username)) return me;
    say(`${bot.setup.tokenKey} answers as @${me.username}, not as @${bot.username}`);
  } catch (err) {
    if (!(err instanceof LaunchwrightError)) throw err;
    say(redactToken(`getMe failed: ${messageOf(err)}`, token));
  }
  return null;
}

class Runner {
  private readonly o: SetupRun;
  private readonly wanted: Record<SetupStepName, Wanted | undefined>;
  private receipt: ReceiptSteps;
  private me: TgBotInfo | null | undefined;
  private token: string | undefined;
  private owner: OwnerSession | undefined;
  private owned = false;
  private readonly carry: { token?: string } = {};

  constructor(o: SetupRun, wanted: Record<SetupStepName, Wanted | undefined>, receipt: ReceiptSteps, me: TgBotInfo | null | undefined) {
    this.o = o;
    this.wanted = wanted;
    this.receipt = receipt;
    this.me = me;
    this.token = o.token;
  }

  async run(): Promise<SetupResult> {
    const rows: SetupRow[] = [];
    try {
      for (const name of this.o.steps) {
        const row = await this.step(name);
        rows.push(row);
        if (row.state === 'failed') return { rows, stoppedAt: name };
      }
      return { rows };
    } finally {
      await this.owner?.close();
    }
  }

  private async step(name: SetupStepName): Promise<SetupRow> {
    const want = this.wanted[name];
    const row = (state: RowState, known: string): SetupRow => ({ step: name, state, value: describeWanted(want), known });
    if (want === undefined) return row('skipped', `no value in telegram.bots.${this.o.bot.name}.${STEP_CONFIG[name]}`);
    const step = STEPS[name];
    const facts: StepFacts = { username: this.o.bot.username, want, receipt: this.receipt[name], me: this.me, hasToken: Boolean(this.token) };
    const check = step.check(facts);
    if (check.state !== 'open') return row(check.state, check.known);
    const missing = Object.keys(want.files).filter((path) => want.files[path] === null);
    if (missing.length > 0) return row('blocked', `the project has no file ${missing.join(', ')}`);
    if (step.needsMainApp && !this.hasMainApp()) return row('blocked', `the bot has no Main Mini App: set telegram.bots.${this.o.bot.name}.${STEP_CONFIG['main-app']}`);
    if (!this.o.apply) return row('open', check.known);
    // An owner account that does not open ends the run: no step can go on without it.
    this.owner ??= await this.o.open();
    try {
      await this.apply(name, step, facts, this.owner);
      return row('set', check.known);
    } catch (err) {
      if (!(err instanceof LaunchwrightError)) throw err;
      return row('failed', redactToken(messageOf(err)));
    }
  }

  private hasMainApp(): boolean {
    return this.me?.has_main_web_app === true || this.wanted['main-app'] !== undefined || this.receipt['main-app'] !== undefined;
  }

  private async apply(name: SetupStepName, step: Step, facts: StepFacts, owner: OwnerSession): Promise<void> {
    const run: StepRun = {
      ...facts,
      chat: owner.chat,
      file: (path) => join(this.o.root, path),
      replacePreviews: (paths) => owner.replacePreviews(this.o.bot.username, paths),
      carry: this.carry,
      saveToken: (token) => this.saveToken(token),
    };
    await this.withFloodWaits(async () => {
      if (name !== 'create') await this.checkOwner(owner.chat);
      await step.apply(run);
    });
    if (name === 'create') this.owned = true;
    await this.record(name, facts.want);
    if (step.seen && this.token) await this.readBack(name, step, facts.want);
  }

  /** The account must own the bot before a step changes it. `/mybots` lists its bots. */
  private async checkOwner(chat: SetupChat): Promise<void> {
    if (this.owned) return;
    const { username } = this.o.bot;
    if (!(await ownedBots(chat)).some((b) => sameUsername(b, username))) throw new SetupStop('telegram.setup.owner', `The owner account does not own @${username}. Use the account that owns it, or run the step create.`);
    this.owned = true;
  }

  /** Runs `work` again after each short wait that BotFather asks for. A step starts from its first command, so it can run twice. */
  private async withFloodWaits(work: () => Promise<void>): Promise<void> {
    for (let retries = 0; ; retries++) {
      try {
        return await work();
      } catch (err) {
        const seconds = err instanceof SetupStop ? err.seconds : undefined;
        if (seconds === undefined || seconds > FLOOD_WAIT_LIMIT_S || retries === FLOOD_RETRIES) throw err;
        this.o.say(`BotFather asks for a wait of ${seconds} s: waiting`);
        await this.o.clock.sleep(seconds * 1000);
      }
    }
  }

  private async saveToken(token: string): Promise<void> {
    const { bot } = this.o;
    const me = await this.o.getMe(token);
    if (!sameUsername(me.username, bot.username)) throw new SetupStop('telegram.setup.reply', `The token of BotFather answers as @${me.username}, not as @${bot.username}.`);
    await this.o.writeToken(token);
    this.o.say(`${bot.setup.tokenKey} set, ${token.length} characters`);
    this.token = token;
    this.me = me;
  }

  private async record(name: SetupStepName, want: Wanted): Promise<void> {
    const { bot, receiptFile, clock } = this.o;
    this.receipt = { ...this.receipt, [name]: { values: want.values, files: want.files as Record<string, string>, at: clock.date().toISOString() } };
    const steps = Object.fromEntries(SETUP_STEPS.filter((s) => this.receipt[s]).map((s) => [s, this.receipt[s]])) as ReceiptSteps;
    await writeReceipt(receiptFile, { bot: bot.name, username: bot.username, steps });
  }

  /** BotFather said that the value is set. `getMe` can show it later, so another answer is a warning. */
  private async readBack(name: SetupStepName, step: Step, want: Wanted): Promise<void> {
    this.me = await readMe(this.o, this.token);
    if (this.me && !step.seen?.(this.me, want)) this.o.say(`${name}: BotFather accepted the value, and getMe does not show it yet. Check it with lw tg checklist ${this.o.bot.name}.`);
  }
}

/** Runs the steps. A dry run opens no connection and changes nothing. */
export async function runSetup(o: SetupRun): Promise<SetupResult> {
  const wanted = await wantedSteps(o.bot, o.root);
  const receipt = await readReceipt(o.receiptFile, o.bot.username);
  return new Runner(o, wanted, receipt, o.apply ? await readMe(o, o.token) : undefined).run();
}
