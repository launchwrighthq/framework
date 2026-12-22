// `lw tg setup <bot>`: a dry run by default, and with `--apply` the open steps over the owner account.
// It reads the raw config section, because a bot that BotFather has not made yet has no token, and
// an app with such a bot does not boot.
import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import { parseCommandArgs, UsageError } from '@launchwrighthq/kernel/args';
import { accountLabels, type EnvValues, openOwner, ownerAccount } from '../bots/services/setup/accounts.mts';
import { openChat } from '../bots/services/setup/chat.mts';
import { OwnerLink } from '../bots/services/setup/owner-link.mts';
import { replacePreviews } from '../bots/services/setup/previews.mts';
import { receiptPath, sameUsername, SETUP_STEPS, type SetupStepName } from '../bots/services/setup/receipt.mts';
import { type OwnerSession, runSetup, type SetupResult } from '../bots/services/setup/run.mts';
import type { SetupBot } from '../bots/services/setup/wanted.mts';
import { botNameSchema, botSetupConfig, telegramConfig } from '../config.mts';
import { BotApi } from '../engine/services/api.mts';
import { portsOf, type TgPorts, type TgProjectOptions, valuesOf } from './tg-ports.mts';

/** The environments whose bot no user sees. Any other one asks for the username before the first write. */
const PRIVATE_ENVS = new Set(['local', 'test']);

const sectionSchema = z.object({
  apiUrl: telegramConfig.shape.apiUrl,
  timeoutMs: telegramConfig.shape.timeoutMs,
  receiptsDir: telegramConfig.shape.receiptsDir,
  bots: z.record(botNameSchema, z.object({ username: z.string().optional(), setup: botSetupConfig.prefault({}) })).default({}),
});
type Section = z.infer<typeof sectionSchema>;

interface SetupFlags {
  bot: string;
  account?: string | undefined;
  apply: boolean;
  step?: SetupStepName | undefined;
  from?: SetupStepName | undefined;
}

function stepFlag(name: string, value: string | undefined): SetupStepName | undefined {
  const step = SETUP_STEPS.find((s) => s === value);
  if (value !== undefined && step === undefined) throw new UsageError(`--${name} ${value} is no step; use one of ${SETUP_STEPS.join(', ')}`);
  return step;
}

function parse(args: readonly string[]): SetupFlags {
  const { positionals, values, switches } = parseCommandArgs({ values: ['account', 'step', 'from'], switches: ['apply'] }, args);
  if (positionals.length !== 1) throw new UsageError('setup needs one bot');
  if (values.step !== undefined && values.from !== undefined) throw new UsageError('--step and --from do not go together');
  return { bot: positionals[0] as string, account: values.account, apply: switches.has('apply'), step: stepFlag('step', values.step), from: stepFlag('from', values.from) };
}

function sectionOf(config: Record<string, unknown> | undefined): Section {
  const parsed = sectionSchema.safeParse(config?.['telegram'] ?? {});
  if (!parsed.success) throw new LaunchwrightError('telegram.setup.config', `Config section telegram: ${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

function botOf(section: Section, name: string): SetupBot {
  const found = Object.hasOwn(section.bots, name) ? section.bots[name] : undefined;
  if (found === undefined) throw new LaunchwrightError('telegram.command.bot', `No bot is named "${name}" in config telegram.bots.`, { context: { bot: name } });
  const username = found.username?.replace(/^@/, '');
  if (!username) throw new LaunchwrightError('telegram.setup.config', `telegram.bots.${name}.username is not set. A setup needs the username of the bot.`, { context: { bot: name } });
  return { name, username, setup: found.setup };
}

/** `--account`, else `setup.account`, else the only owner account. */
function accountOf(flags: SetupFlags, bot: SetupBot, values: EnvValues): string | undefined {
  const labels = accountLabels(values);
  return flags.account ?? bot.setup.account ?? (labels.length === 1 ? labels[0] : undefined);
}

async function confirm(env: string, username: string, ports: TgPorts): Promise<void> {
  if (PRIVATE_ENVS.has(env)) return;
  const typed = await ports.prompts().ask(`Type the username of the bot to change it in ${env} (@${username}): `);
  if (!sameUsername(typed.trim().replace(/^@/, ''), username)) throw new LaunchwrightError('telegram.setup.confirm', 'The username does not match. Nothing was written.');
}

async function openSession(label: string | undefined, values: EnvValues, opts: TgProjectOptions, ports: TgPorts): Promise<OwnerSession> {
  if (label === undefined) {
    const labels = accountLabels(values);
    throw new LaunchwrightError('telegram.setup.account', labels.length === 0 ? 'The project has no owner account. Add one with lw tg account add <label>.' : `The project has the owner accounts ${labels.join(', ')}. Name one with --account.`);
  }
  const link = await openOwner(ownerAccount(label, values), ports.connect, ports.logger);
  const owner = new OwnerLink(link, ports, opts.out);
  try {
    const chat = await openChat(owner, ports.probe);
    const close = () => link.close();
    return { chat, close, replacePreviews: (username, paths) => replacePreviews(owner, username, paths, ports.probe) };
  } catch (err) {
    await link.close();
    throw err;
  }
}

/** The command that goes on from a stopped step. With `--step`, only that step runs again. */
function resumeLine(flags: SetupFlags, env: string, label: string | undefined, at: SetupStepName): string {
  const account = label === undefined ? '' : ` --account ${label}`;
  return `Continue with: lw --env ${env} tg setup ${flags.bot}${account} --apply ${flags.step === undefined ? '--from' : '--step'} ${at}`;
}

function report(result: SetupResult, out: (line: string) => void): void {
  for (const { step, state, value, known } of result.rows) out(`  [${state}] ${step}${value === '' ? '' : `: ${value}`} (${known})`);
}

export async function runBotSetup(args: readonly string[], opts: TgProjectOptions): Promise<number> {
  const flags = parse(args);
  const section = sectionOf(opts.config);
  const bot = botOf(section, flags.bot);
  const env = opts.env ?? 'local';
  const envFile = opts.envFile ?? `.env.${env}`;
  const values = valuesOf(opts);
  const label = accountOf(flags, bot, values);
  const ports = portsOf(opts);
  const from = flags.from === undefined ? 0 : SETUP_STEPS.indexOf(flags.from);
  opts.out(`${bot.name} (@${bot.username}) in ${env}, owner account ${label ?? 'not chosen'}. ${flags.apply ? 'Applies the open steps.' : 'Dry run: it opens no connection, and --apply sets the open steps.'}`);
  const { tokenKey } = bot.setup;
  const result = await runSetup({
    bot,
    root: opts.cwd,
    receiptFile: receiptPath({ root: opts.cwd, dir: section.receiptsDir, env, bot: bot.name }),
    steps: flags.step === undefined ? SETUP_STEPS.slice(from) : [flags.step],
    apply: flags.apply,
    // The env file wins here: the token step writes into it, and a second run must see that token.
    token: opts.envValues?.[tokenKey] || values[tokenKey],
    async open() {
      await confirm(env, bot.username, ports);
      return openSession(label, values, opts, ports);
    },
    getMe: (token) => new BotApi({ token, apiUrl: section.apiUrl, timeoutMs: section.timeoutMs, ...(ports.fetch ? { fetch: ports.fetch } : {}) }).getMe(),
    writeToken: (token) => ports.envWriter.set(envFile, tokenKey, token),
    clock: ports.clock,
    say: opts.out,
  });
  report(result, opts.out);
  if (result.stoppedAt !== undefined) opts.err(resumeLine(flags, env, label, result.stoppedAt));
  return result.rows.some((r) => r.state === 'failed' || r.state === 'blocked') ? 1 : 0;
}
