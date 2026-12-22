// The setup steps of a bot: per step, a check that reads what is known, and an apply that talks to
// BotFather over the owner account.
import type { TgBotInfo } from '../../../engine/services/types.mts';
import type { Reply, SetupChat } from './chat.mts';
import { SetupStop } from './owner-link.mts';
import { type ReceiptEntry, sameUsername, type SetupStepName } from './receipt.mts';
import { matchesReceipt, type Wanted } from './wanted.mts';
import { COMMANDS, createdUsername, LABELS, MENU_PATHS, REPLIES, tokenIn } from './wording.mts';

/** Telegram lets one account own at most 20 bots. */
export const MAX_BOTS = 20;

/** What is known about a step before it runs. */
export interface StepFacts {
  username: string;
  want: Wanted;
  receipt: ReceiptEntry | undefined;
  /** `getMe` of the bot. Null when no token answers as the bot. Undefined in a dry run, which asks nothing. */
  me: TgBotInfo | null | undefined;
  /** True when the env holds a value for the token key. */
  hasToken: boolean;
}

export interface StepRun extends StepFacts {
  chat: SetupChat;
  /** The absolute path of a project file. */
  file(path: string): string;
  replacePreviews(paths: readonly string[]): Promise<void>;
  /** The token that `create` read, for `token` to save. It stays in memory. */
  carry: { token?: string };
  saveToken(token: string): Promise<void>;
}

export interface Check {
  state: 'done' | 'open' | 'blocked';
  known: string;
}

export interface Step {
  check(facts: StepFacts): Check;
  apply(run: StepRun): Promise<void>;
  /** Reads the setting from `getMe`, which then answers for the step after the write. */
  seen?(me: TgBotInfo, want: Wanted): boolean;
  /** BotFather shows the screen of the step only for a bot with a Main Mini App. */
  needsMainApp?: true;
}

const done = (known: string): Check => ({ state: 'done', known });
const open = (known: string): Check => ({ state: 'open', known });
const NO_ANSWER = 'no token in the env answers as the bot';

function byReceipt({ receipt, want }: StepFacts): Check {
  if (receipt === undefined) return open('no receipt');
  const day = receipt.at.slice(0, 10);
  return matchesReceipt(receipt, want) ? done(`set on ${day} (receipt)`) : open(`config changed after the receipt of ${day}`);
}

function byMe(facts: StepFacts, seen: (me: TgBotInfo, want: Wanted) => boolean): Check {
  if (facts.me === undefined) return byReceipt(facts);
  if (facts.me === null) return open(NO_ANSWER);
  return seen(facts.me, facts.want) ? done('as wanted (getMe)') : open('another value (getMe)');
}

const value = (want: Wanted, key: string): string => want.values[key] as string;

async function openBot(chat: SetupChat, username: string): Promise<Reply> {
  await chat.send(COMMANDS.myBots, REPLIES.chooseBot);
  return chat.tap(LABELS.bot(username), REPLIES.botMenu);
}

/** Opens the bot and presses each label in turn. Gives the last reply, which `last` matches. */
async function walk(chat: SetupChat, username: string, path: readonly string[], last: RegExp = REPLIES.any): Promise<Reply> {
  let reply = await openBot(chat, username);
  for (const [i, label] of path.entries()) reply = await chat.tap(label, i === path.length - 1 ? last : REPLIES.any);
  return reply;
}

/** A command that asks for the bot first. The bot is pressed and never typed, because a text that starts with `@bot` is an inline query. */
async function command(chat: SetupChat, text: string, username: string, prompt: RegExp): Promise<Reply> {
  await chat.send(text, REPLIES.chooseBot);
  return chat.tap(LABELS.bot(username), prompt);
}

/** The bots that `/mybots` lists, as usernames. */
export async function ownedBots(chat: SetupChat): Promise<string[]> {
  const { buttons } = await chat.send(COMMANDS.myBots, REPLIES.chooseBot);
  return buttons.filter((b) => b.startsWith('@')).map((b) => b.slice(1));
}

const create: Step = {
  check(facts) {
    if (facts.me) return done(`@${facts.me.username} answers (getMe)`);
    if (facts.me === null) return open(NO_ANSWER);
    return facts.receipt || facts.hasToken ? done(facts.receipt ? `made on ${facts.receipt.at.slice(0, 10)} (receipt)` : 'a token is set') : open('no receipt and no token');
  },
  async apply({ chat, want, username, carry }) {
    const owned = await ownedBots(chat);
    if (owned.some((b) => sameUsername(b, username))) return;
    if (owned.length >= MAX_BOTS) throw new SetupStop('telegram.setup.owner', `The account owns ${owned.length} bots, and Telegram allows ${MAX_BOTS}. Use another owner account.`);
    await chat.send(COMMANDS.newBot, REPLIES.newBotName);
    await chat.send(value(want, 'name'), REPLIES.newBotUsername);
    const { text } = await chat.send(username, REPLIES.newBotDone);
    const given = createdUsername(text);
    if (given !== undefined && !sameUsername(given, username)) throw new SetupStop('telegram.setup.reply', `BotFather made @${given} and not @${username}.`);
    const token = tokenIn(text);
    if (token !== undefined) carry.token = token;
  },
};

const token: Step = {
  check(facts) {
    const key = value(facts.want, 'key');
    if (facts.me) return done(`${key} answers as @${facts.me.username} (getMe)`);
    if (facts.me === null) return open(NO_ANSWER);
    return facts.hasToken ? done(`${key} is set`) : open(`${key} is not set`);
  },
  async apply({ chat, username, carry, saveToken }) {
    let found = carry.token;
    if (found === undefined) {
      await openBot(chat, username);
      found = tokenIn((await chat.tap(LABELS.apiToken, REPLIES.token)).text);
    }
    if (found === undefined) throw new SetupStop('telegram.setup.reply', `The answer of BotFather to "${LABELS.apiToken}" holds no token.`);
    await saveToken(found);
  },
};

/** A setting with the keys Enable and Disable. */
function switchStep(text: string, seen: (me: TgBotInfo) => boolean): Step {
  const matches = (me: TgBotInfo, want: Wanted): boolean => seen(me) === (value(want, 'state') === 'on');
  return {
    seen: matches,
    check: (facts) => byMe(facts, matches),
    async apply({ chat, username, want }) {
      await command(chat, text, username, REPLIES.switchPrompt);
      await chat.tap(value(want, 'state') === 'on' ? LABELS.enable : LABELS.disable, REPLIES.success);
    },
  };
}

const inlineSeen = (me: TgBotInfo, want: Wanted): boolean => (me.supports_inline_queries === true) === (value(want, 'state') === 'on');

const inline: Step = {
  seen: inlineSeen,
  check(facts) {
    const seen = byMe(facts, inlineSeen);
    // `getMe` holds no placeholder: a receipt with another one opens the step again.
    return seen.state === 'done' && facts.receipt ? byReceipt(facts) : seen;
  },
  async apply({ chat, username, want }) {
    await command(chat, COMMANDS.inline, username, REPLIES.inlinePrompt);
    await chat.send(want.values['placeholder'] ?? COMMANDS.empty, REPLIES.success);
  },
};

const mainAppSeen = (me: TgBotInfo): boolean => me.has_main_web_app === true;

const mainApp: Step = {
  seen: mainAppSeen,
  check: (facts) => (facts.me && !mainAppSeen(facts.me) ? open('off (getMe)') : byReceipt(facts)),
  async apply({ chat, username, want }) {
    const [settings, configure, enable] = MENU_PATHS.mainMiniApp;
    const menu = await walk(chat, username, [settings, configure]);
    await chat.tap(menu.buttons.some((b) => b.includes(enable)) ? enable : LABELS.editMiniAppUrl, REPLIES.urlPrompt);
    await chat.send(value(want, 'url'), REPLIES.success);
  },
};

const privacyLink: Step = {
  check: byReceipt,
  async apply({ chat, username, want }) {
    await walk(chat, username, MENU_PATHS.privacyLink, REPLIES.privacyPolicyPrompt);
    await chat.send(value(want, 'url'), REPLIES.success);
  },
};

const onlyFile = (want: Wanted): string => Object.keys(want.files)[0] as string;

const descriptionPicture: Step = {
  check: byReceipt,
  async apply({ chat, username, want, file }) {
    await walk(chat, username, MENU_PATHS.descriptionPicture, REPLIES.picturePrompt);
    await chat.upload(file(onlyFile(want)), 'gif', REPLIES.success);
  },
};

const previews: Step = {
  needsMainApp: true,
  check: byReceipt,
  apply: ({ want, file, replacePreviews }) => replacePreviews(Object.keys(want.files).map(file)),
};

const splash: Step = {
  needsMainApp: true,
  check: byReceipt,
  async apply({ chat, username, want, file }) {
    const colour = value(want, 'colour');
    await walk(chat, username, MENU_PATHS.splashScreen, REPLIES.splashIconPrompt);
    let reply = await chat.upload(file(onlyFile(want)), 'file', REPLIES.splashNext);
    // BotFather asks for the background and the header, each as "<light> <dark>", and only while they are default.
    for (let asked = 0; asked < 2 && !REPLIES.splashDone.test(reply.text); asked++) reply = await chat.send(`${colour} ${colour}`, REPLIES.splashNext);
    if (!REPLIES.splashDone.test(reply.text)) throw new SetupStop('telegram.setup.reply', `BotFather asks for a third colour: ${reply.text}`);
    const [settings, configure] = MENU_PATHS.splashScreen;
    await walk(chat, username, [settings, configure], REPLIES.splashBackground(colour));
  },
};

const TEXT_FIELDS = ['title', 'description', 'url'] as const;

async function newApp({ chat, username, want, file }: StepRun): Promise<void> {
  await command(chat, COMMANDS.newApp, username, REPLIES.appTitle);
  await chat.send(value(want, 'title'), REPLIES.appDescription);
  await chat.send(value(want, 'description'), REPLIES.appPhoto);
  await chat.upload(file(onlyFile(want)), 'gallery', REPLIES.appGif);
  await chat.send(COMMANDS.empty, REPLIES.appUrl);
  await chat.send(value(want, 'url'), REPLIES.appShortName);
  await chat.send(value(want, 'shortName'), REPLIES.appDone);
}

const app: Step = {
  check(facts) {
    const made = facts.receipt?.values['shortName'];
    if (made !== undefined && made !== value(facts.want, 'shortName')) return { state: 'blocked', known: `the receipt has the short name ${made}, and a new one is a new app: remove the step from the receipt to make it` };
    return byReceipt(facts);
  },
  async apply(run) {
    const { chat, username, want, receipt, file } = run;
    const button = LABELS.app(username, value(want, 'shortName'));
    const list = await chat.send(COMMANDS.myApps, REPLIES.appList);
    if (!list.buttons.some((b) => sameUsername(b, button))) return newApp(run);
    const photo = onlyFile(want);
    // Nothing reads an app back, so without a receipt each field is set.
    const edits: Array<[label: string, answer: () => Promise<Reply>]> = TEXT_FIELDS.filter((f) => receipt?.values[f] !== want.values[f]).map((f) => [LABELS.appEdit[f], () => chat.send(value(want, f), REPLIES.success)]);
    if (receipt?.files[photo] !== want.files[photo]) edits.push([LABELS.appEdit.photo, () => chat.upload(file(photo), 'gallery', REPLIES.success)]);
    for (const [i, [label, answer]] of edits.entries()) {
      if (i > 0) await chat.send(COMMANDS.myApps, REPLIES.appList);
      await chat.tap(button, REPLIES.appMenu);
      await chat.tap(label, REPLIES.any);
      await answer();
    }
  },
};

export const STEPS: Readonly<Record<SetupStepName, Step>> = {
  create,
  token,
  inline,
  groups: switchStep(COMMANDS.joinGroups, (me) => me.can_join_groups === true),
  'group-privacy': switchStep(COMMANDS.privacy, (me) => me.can_read_all_group_messages !== true),
  'main-app': mainApp,
  'privacy-link': privacyLink,
  'description-picture': descriptionPicture,
  previews,
  splash,
  app,
};
