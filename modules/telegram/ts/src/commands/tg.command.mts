// `lw tg menu sync`, `lw tg webhook set`, `lw tg webhook info` and `lw tg checklist` on a booted app,
// and `lw tg account` and `lw tg setup` without one. No line prints a token, a session or a webhook secret.
import { type App, CONFIG, LaunchwrightError, projectRoot } from '@launchwrighthq/kernel';
import { parseCommandArgs, runCommand, UsageError } from '@launchwrighthq/kernel/args';
import { BOTFATHER_ROWS, checklistFor, unknownChecklistKeys } from '../bots/services/checklist.mts';
import { configReceipts } from '../bots/services/setup/wanted.mts';
import type { TelegramConfig } from '../config.mts';
import { type BotRef, isConfigBot } from '../engine/services/context.mts';
import { TELEGRAM, TELEGRAM_BOTS, TELEGRAM_MENU, TELEGRAM_PROFILE } from '../tokens.mts';
import { runAccount } from './tg-account.mts';
import type { TgProjectOptions } from './tg-ports.mts';
import { runBotSetup } from './tg-setup.mts';

export interface TgCommandOptions extends Partial<TgProjectOptions> {
  /** The project's app, booted with the telegram provider. `account` and `setup` get none. */
  app?: App;
  out: (line: string) => void;
  err: (line: string) => void;
}

type BootedOptions = TgCommandOptions & { app: App };

const USAGE = [
  'usage: lw tg menu sync [bot ...] [--force]      sync the command menu and the profile of each bot',
  '       lw tg webhook set [bot ...] [--drop]     set the webhook (URL, derived secret, update kinds) of each webhook bot',
  '       lw tg webhook info [bot ...]             print the webhook state of each bot',
  '       lw tg checklist [bot ...]                print the BotFather steps of each bot; exit 1 when one is to do',
  '       lw tg account add <label> [--app app<N>] sign an owner account in on this terminal and write its operator keys',
  '       lw tg account list                       list the owner accounts',
  '       lw tg account check <label>              prove that the session of an account works',
  '       lw tg account rm <label>                 sign an account out and remove its keys',
  '       lw tg setup <bot> [--account <label>]    print what a setup would set in BotFather; it opens no connection',
  '       lw tg setup <bot> --apply [--step <step> | --from <step>]   set the open steps over the owner account',
];

function usage(opts: TgCommandOptions, problem?: string): number {
  if (problem) opts.err(problem);
  for (const line of USAGE) opts.err(line);
  return 2;
}

/** Splits names and flags (`--force` in `allowed`, the same in `flags`). Returns null for an unknown flag. */
function parse(args: string[], allowed: string[]): { names: string[]; flags: Set<string> } | null {
  try {
    const parsed = parseCommandArgs({ switches: allowed.map((flag) => flag.slice(2)) }, args);
    return { names: parsed.positionals, flags: new Set([...parsed.switches].map((name) => `--${name}`)) };
  } catch (cause) {
    if (cause instanceof UsageError) return null;
    throw cause;
  }
}

/** The bots that the names select: all bots without names. An unknown name fails. */
async function selectBots(app: App, names: string[]): Promise<BotRef[]> {
  const registry = app.get(TELEGRAM_BOTS);
  if (names.length === 0) return registry.list();
  const out: BotRef[] = [];
  for (const name of names) {
    const bot = await registry.byName(name);
    if (!bot) throw new LaunchwrightError('telegram.command.bot', `No bot is named "${name}".`, { context: { bot: name } });
    out.push(bot);
  }
  return out;
}

async function menuSync(args: string[], opts: BootedOptions): Promise<number> {
  const p = parse(args, ['--force']);
  if (!p) return usage(opts, `unknown flag in: ${args.join(' ')}`);
  const cfg = opts.app.get(CONFIG).section<TelegramConfig>('telegram');
  const force = p.flags.has('--force');
  for (const bot of await selectBots(opts.app, p.names)) {
    const results = await opts.app.get(TELEGRAM_MENU).sync(bot, { force });
    const profile = isConfigBot(bot) ? cfg.bots[bot.name]?.profile : undefined;
    if (profile && Object.keys(profile).length > 0) results.push(...(await opts.app.get(TELEGRAM_PROFILE).sync(bot, profile, { force })));
    for (const r of results) opts.out(`${r.bot} ${r.scope} ${r.language || '*'} ${r.action}`);
  }
  return 0;
}

async function webhookSet(args: string[], opts: BootedOptions): Promise<number> {
  const p = parse(args, ['--drop']);
  if (!p) return usage(opts, `unknown flag in: ${args.join(' ')}`);
  const runtime = opts.app.get(TELEGRAM);
  const bots = (await selectBots(opts.app, p.names)).filter((b) => p.names.length > 0 || b.transport === 'webhook');
  for (const bot of bots) {
    const { url, allowedUpdates } = await runtime.setWebhook(bot, { dropPendingUpdates: p.flags.has('--drop') });
    opts.out(`${bot.name} ${url} ${allowedUpdates.join(',')}`);
  }
  return 0;
}

async function webhookInfo(args: string[], opts: BootedOptions): Promise<number> {
  const p = parse(args, []);
  if (!p) return usage(opts, `unknown flag in: ${args.join(' ')}`);
  for (const bot of await selectBots(opts.app, p.names)) {
    const info = await (await opts.app.get(TELEGRAM_BOTS).api(bot.id)).getWebhookInfo();
    const error = info.last_error_message ? ` last_error="${info.last_error_message}"` : '';
    opts.out(`${bot.name} url=${info.url || '-'} pending=${info.pending_update_count}${error}`);
  }
  return 0;
}

async function checklist(args: string[], opts: BootedOptions): Promise<number> {
  const p = parse(args, []);
  if (!p) return usage(opts, `unknown flag in: ${args.join(' ')}`);
  const config = opts.app.get(CONFIG);
  const cfg = config.section<TelegramConfig>('telegram');
  let todo = 0;
  for (const bot of await selectBots(opts.app, p.names)) {
    const want = (isConfigBot(bot) ? cfg.bots[bot.name]?.checklist : undefined) ?? {};
    const unknown = unknownChecklistKeys(want);
    if (unknown.length > 0) {
      opts.err(`telegram.bots.${bot.name}.checklist has unknown rows: ${unknown.join(', ')}`);
      return 2;
    }
    const me = await (await opts.app.get(TELEGRAM_BOTS).api(bot.id)).getMe();
    const receipts = isConfigBot(bot) ? await configReceipts(cfg, bot.name, { root: opts.cwd ?? projectRoot(process.cwd()), env: config.env })(me.username) : {};
    const items = checklistFor(me, want, BOTFATHER_ROWS, receipts);
    opts.out(`${bot.name} (@${me.username})`);
    if (items.length === 0) opts.out('  no checklist rows in config');
    for (const item of items) {
      if (item.status === 'todo') todo += 1;
      const target = item.want ? 'on' : 'off';
      const source = item.receiptAt === undefined ? `BotFather: ${item.path}` : `receipt of ${item.receiptAt.slice(0, 10)}`;
      opts.out(`  [${item.status}] ${item.label}: ${target} (${source})`);
    }
  }
  return todo > 0 ? 1 : 0;
}

/** Runs a command of the project without an app. */
function projectCommand(run: (args: readonly string[], opts: TgProjectOptions) => Promise<number>, args: readonly string[], opts: TgCommandOptions): Promise<number> {
  const { cwd = projectRoot(process.cwd()) } = opts;
  return runCommand(() => run(args, { ...opts, cwd }), { err: opts.err, lines: USAGE });
}

const RUN_KEYS = { need: 'runKeySet', as: 'runKeys' };
const ENV_VALUES = { need: 'envFileValues', as: 'envValues' };

/** The command spec. The CLI registers it under its name. `run` returns the exit code. */
export const tgCommand = {
  name: 'tg',
  summary: 'Sync Telegram bot menus, set webhooks, print the BotFather checklist and set a bot up over an owner account',
  app: 'boot' as const,
  projectProviders: 'all' as const,
  subcommands: {
    account: { app: 'none' as const, needs: [ENV_VALUES, RUN_KEYS] },
    setup: { app: 'none' as const, needs: ['envFileConfig', ENV_VALUES, 'envFile', RUN_KEYS] },
  },
  async run(args: string[], opts: TgCommandOptions): Promise<number> {
    const [a, b, ...rest] = args;
    if (a === 'account') return projectCommand(runAccount, args.slice(1), opts);
    if (a === 'setup') return projectCommand(runBotSetup, args.slice(1), opts);
    const { app } = opts;
    if (app === undefined) return usage(opts, 'lw tg needs the booted app of a project');
    const booted = { ...opts, app };
    if (a === 'menu' && b === 'sync') return menuSync(rest, booted);
    if (a === 'webhook' && b === 'set') return webhookSet(rest, booted);
    if (a === 'webhook' && b === 'info') return webhookInfo(rest, booted);
    if (a === 'checklist') return checklist(b === undefined ? rest : [b, ...rest], booted);
    return usage(opts);
  },
};

export default tgCommand;
