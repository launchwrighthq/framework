// `lw tg menu sync`, `lw tg webhook set`, `lw tg webhook info` and `lw tg checklist` on a booted app.
// No line prints a token or a webhook secret.
import { type App, CONFIG, LaunchwrightError } from '@launchwrighthq/kernel';
import { parseCommandArgs, UsageError } from '@launchwrighthq/kernel/args';
import { checklistFor, unknownChecklistKeys } from '../bots/services/checklist.mts';
import type { TelegramConfig } from '../config.mts';
import { type BotRef, isConfigBot } from '../engine/services/context.mts';
import { TELEGRAM, TELEGRAM_BOTS, TELEGRAM_MENU, TELEGRAM_PROFILE } from '../tokens.mts';

export interface TgCommandOptions {
  /** The project's app, booted with the telegram provider. */
  app: App;
  out: (line: string) => void;
  err: (line: string) => void;
}

const USAGE = [
  'usage: lw tg menu sync [bot ...] [--force]      sync the command menu and the profile of each bot',
  '       lw tg webhook set [bot ...] [--drop]     set the webhook (URL, derived secret, update kinds) of each webhook bot',
  '       lw tg webhook info [bot ...]             print the webhook state of each bot',
  '       lw tg checklist [bot ...]                print the BotFather steps of each bot; exit 1 when one is to do',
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

async function menuSync(args: string[], opts: TgCommandOptions): Promise<number> {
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

async function webhookSet(args: string[], opts: TgCommandOptions): Promise<number> {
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

async function webhookInfo(args: string[], opts: TgCommandOptions): Promise<number> {
  const p = parse(args, []);
  if (!p) return usage(opts, `unknown flag in: ${args.join(' ')}`);
  for (const bot of await selectBots(opts.app, p.names)) {
    const info = await (await opts.app.get(TELEGRAM_BOTS).api(bot.id)).getWebhookInfo();
    const error = info.last_error_message ? ` last_error="${info.last_error_message}"` : '';
    opts.out(`${bot.name} url=${info.url || '-'} pending=${info.pending_update_count}${error}`);
  }
  return 0;
}

async function checklist(args: string[], opts: TgCommandOptions): Promise<number> {
  const p = parse(args, []);
  if (!p) return usage(opts, `unknown flag in: ${args.join(' ')}`);
  const cfg = opts.app.get(CONFIG).section<TelegramConfig>('telegram');
  let todo = 0;
  for (const bot of await selectBots(opts.app, p.names)) {
    const want = (isConfigBot(bot) ? cfg.bots[bot.name]?.checklist : undefined) ?? {};
    const unknown = unknownChecklistKeys(want);
    if (unknown.length > 0) {
      opts.err(`telegram.bots.${bot.name}.checklist has unknown rows: ${unknown.join(', ')}`);
      return 2;
    }
    const me = await (await opts.app.get(TELEGRAM_BOTS).api(bot.id)).getMe();
    const items = checklistFor(me, want);
    opts.out(`${bot.name} (@${me.username})`);
    if (items.length === 0) opts.out('  no checklist rows in config');
    for (const item of items) {
      if (item.status === 'todo') todo += 1;
      const target = item.want ? 'on' : 'off';
      opts.out(`  [${item.status}] ${item.label}: ${target} (BotFather: ${item.path})`);
    }
  }
  return todo > 0 ? 1 : 0;
}

/** The command spec. The CLI registers it under its name. `run` returns the exit code. */
export const tgCommand = {
  name: 'tg',
  summary: 'Sync Telegram bot menus, set webhooks and print the BotFather checklist',
  app: 'boot' as const,
  projectProviders: 'all' as const,
  async run(args: string[], opts: TgCommandOptions): Promise<number> {
    const [a, b, ...rest] = args;
    if (a === 'menu' && b === 'sync') return menuSync(rest, opts);
    if (a === 'webhook' && b === 'set') return webhookSet(rest, opts);
    if (a === 'webhook' && b === 'info') return webhookInfo(rest, opts);
    if (a === 'checklist') return checklist(b === undefined ? rest : [b, ...rest], opts);
    return usage(opts);
  },
};

export default tgCommand;
