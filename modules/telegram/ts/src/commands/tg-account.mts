// `lw tg account add|list|check|rm`: the owner accounts of the project, as operator keys in
// `.env.ci`. No line prints a session, a phone, a code, a password or a user id.
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import { parseCommandArgs, UsageError } from '@launchwrighthq/kernel/args';
import { ACCOUNT_FIELDS, accountApp, type AccountField, accountKey, accountLabels, checkLabel, type EnvValues, openOwner, ownerAccount } from '../bots/services/setup/accounts.mts';
import { type LoginDone, LoginError, loginSteps, type LoginSteps, pickApp, telegramApps } from '../mtproto/index.mts';
import type { Prompts } from './terminal.mts';
import { portsOf, type TgPorts, type TgProjectOptions, valuesOf } from './tg-ports.mts';

/** The env file of the operator keys. No app reads it, and a release env refuses its keys. */
export const OPERATOR_FILE = '.env.ci';

const TRIES = 3;

/** The answers of Telegram for a session that no longer signs in, so nothing is left to sign out. */
const GONE = new Set(['AUTH_KEY_UNREGISTERED', 'SESSION_REVOKED', 'SESSION_EXPIRED', 'USER_DEACTIVATED', 'USER_DEACTIVATED_BAN']);

/** Asks until `answer` takes the text. A wrong text is asked for again, `TRIES` times in all. */
async function untilRight<T>(wrong: LoginError['code'], ask: () => Promise<string>, answer: (text: string) => Promise<T>, say: (line: string) => void): Promise<T> {
  for (let tries = 1; ; tries++) {
    try {
      return await answer(await ask());
    } catch (err) {
      if (!(err instanceof LoginError) || err.code !== wrong || tries === TRIES) throw err;
      say('Telegram does not take it. Try again.');
    }
  }
}

async function signIn(steps: LoginSteps, prompts: Prompts, say: (line: string) => void): Promise<LoginDone> {
  const phone = await prompts.ask('Phone number, with the country code: ');
  const { session, codeHash } = await steps.start(phone);
  const outcome = await untilRight('code_invalid', () => prompts.ask('Code from Telegram: '), (code) => steps.code({ session, phone, codeHash, code }), say);
  if (outcome.done) return outcome;
  const question = outcome.hint === null ? 'Password: ' : `Password (hint: ${outcome.hint}): `;
  return untilRight('password_invalid', () => prompts.askHidden(question), (password) => steps.password({ session: outcome.session, password }), say);
}

/** The app of a new account: `--app`, else a random one. */
function appFor(values: EnvValues, wanted: string | undefined): { name: string; app: { apiId: number; apiHash: string } } {
  const apps = telegramApps(values);
  const name = wanted ?? pickApp(apps);
  if (name === undefined) throw new LaunchwrightError('telegram.account.app', 'No Telegram app is set. Make one on my.telegram.org, then set TELEGRAM_APP0_ID and TELEGRAM_APP0_HASH.');
  const app = apps[name];
  if (app === undefined) throw new UsageError(`--app ${name} is not set; the env has ${Object.keys(apps).join(', ') || 'no Telegram app'}`);
  return { name, app };
}

const aliveLine = (label: string): string => `A session of ${label} with full access to the account can still be alive. End it in Telegram under Settings > Devices.`;

/** Takes a failed `add` back. A step that fails prints a line, so the caller still throws the first error. */
async function undo(label: string, signOut: (() => Promise<void>) | undefined, written: ReadonlyArray<{ key: string }>, opts: TgProjectOptions, ports: TgPorts): Promise<void> {
  try {
    // A session that no file holds stays alive at Telegram, and nobody could sign it out later.
    await signOut?.();
  } catch (err) {
    opts.err(`The sign-out failed: ${messageOf(err)}`);
    opts.err(aliveLine(label));
  }
  for (const { key } of written) {
    try {
      await ports.envWriter.unset(OPERATOR_FILE, key);
    } catch (err) {
      opts.err(`${key} is still in ${OPERATOR_FILE}: ${messageOf(err)}`);
    }
  }
}

async function add(label: string, wanted: string | undefined, opts: TgProjectOptions, ports: TgPorts): Promise<number> {
  const values = valuesOf(opts);
  if (accountLabels(values).includes(label)) throw new LaunchwrightError('telegram.account.exists', `Owner account ${label} exists. Remove it first with lw tg account rm ${label}.`, { context: { label } });
  const { name, app } = appFor(values, wanted);
  const steps = loginSteps(app, { ...ports.login, logger: ports.logger });
  const prompts = ports.prompts();
  const written: Array<{ key: string; characters: number }> = [];
  const write = async (field: AccountField, value: string): Promise<void> => {
    const key = accountKey(label, field);
    await ports.envWriter.set(OPERATOR_FILE, key, value);
    written.push({ key, characters: value.length });
  };
  let session: string | undefined;
  try {
    // A project that cannot store the keys fails here, before Telegram sends a code.
    await write('APP', name);
    const done = await signIn(steps, prompts, opts.out);
    session = done.session;
    await write('USER_ID', done.me.id);
    await write('SESSION', session);
  } catch (err) {
    await undo(label, session === undefined ? undefined : () => steps.signOut(session as string), written, opts, ports);
    throw err;
  }
  for (const { key, characters } of written) opts.out(`${key} set in ${OPERATOR_FILE}, ${characters} characters`);
  opts.out(`Owner account ${label} is signed in under ${name}`);
  return 0;
}

function list(opts: TgProjectOptions): number {
  const values = valuesOf(opts);
  const labels = accountLabels(values);
  if (labels.length === 0) opts.out('No owner account. Add one with lw tg account add <label>.');
  for (const label of labels) {
    const missing = ACCOUNT_FIELDS.map((f) => accountKey(label, f)).filter((key) => !values[key]);
    opts.out(`${label} ${values[accountKey(label, 'APP')] ?? '-'} ${missing.length === 0 ? 'complete' : `incomplete: ${missing.join(', ')} not set`}`);
  }
  return 0;
}

async function check(label: string, opts: TgProjectOptions, ports: TgPorts): Promise<number> {
  const account = ownerAccount(label, valuesOf(opts));
  const link = await openOwner(account, ports.connect, ports.logger);
  await link.close();
  opts.out(`${label}: the session works under ${account.appName}, and it is the account that ${accountKey(label, 'USER_ID')} names`);
  return 0;
}

async function signOut(label: string, values: EnvValues, opts: TgProjectOptions, ports: TgPorts): Promise<void> {
  const session = values[accountKey(label, 'SESSION')];
  if (!session) return opts.out(`${label} has no session to sign out`);
  // Without the name of its app, no later run could sign the session out either.
  if (!values[accountKey(label, 'APP')]) return opts.out(`${accountKey(label, 'APP')} is not set, so the session is not signed out. ${aliveLine(label)}`);
  try {
    await loginSteps(accountApp(label, values).app, { ...ports.login, logger: ports.logger }).signOut(session);
    opts.out(`${label} is signed out of Telegram`);
  } catch (err) {
    if (!(err instanceof LoginError) || err.telegram === null || !GONE.has(err.telegram)) throw err;
    opts.out(`The session of ${label} ended before (${err.telegram}), so there is nothing to sign out`);
  }
}

async function remove(label: string, opts: TgProjectOptions, ports: TgPorts): Promise<number> {
  const values = valuesOf(opts);
  if (!accountLabels(values).includes(label)) throw new LaunchwrightError('telegram.account.unknown', `No owner account is named ${label}.`, { context: { label } });
  await signOut(label, values, opts, ports);
  const keys = ACCOUNT_FIELDS.map((f) => accountKey(label, f)).filter((key) => values[key]);
  for (const key of keys) await ports.envWriter.unset(OPERATOR_FILE, key);
  opts.out(`removed ${keys.join(', ')} from ${OPERATOR_FILE}`);
  return 0;
}

export async function runAccount(args: readonly string[], opts: TgProjectOptions): Promise<number> {
  const [verb, ...rest] = args;
  const { positionals, values } = parseCommandArgs({ values: verb === 'add' ? ['app'] : [] }, rest);
  if (verb === 'list') {
    if (positionals.length > 0) throw new UsageError('account list takes no label');
    return list(opts);
  }
  if (verb !== 'add' && verb !== 'check' && verb !== 'rm') throw new UsageError(verb === undefined ? 'account needs add, list, check or rm' : `unknown account subcommand ${verb}`);
  if (positionals.length !== 1) throw new UsageError(`account ${verb} needs one label`);
  const label = checkLabel(positionals[0] as string);
  const ports = portsOf(opts);
  if (verb === 'add') return add(label, values.app, opts, ports);
  return verb === 'check' ? check(label, opts, ports) : remove(label, opts, ports);
}
