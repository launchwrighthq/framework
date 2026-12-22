// How one account reaches Telegram: under its own app and over its own exit.
import { type ConnectLink, connectLink, type LoginSteps, loginSteps, type TelegramApp, type TelegramLink } from '@launchwrighthq/telegram/mtproto';
import type { UserbotsDeps } from './deps.mts';
import { gaveNoAnswer, UserbotsError } from './errors.mts';

export interface Route {
  connect(session: string): Promise<TelegramLink>;
  /** Runs one step of a sign-in. It throws `LoginError`. */
  signIn<T>(step: (steps: LoginSteps) => Promise<T>): Promise<T>;
}

/** The app of an account. Throws `userbots.app_missing` when its pair is gone. */
function appOf(deps: UserbotsDeps, name: string): TelegramApp {
  const app = deps.settings.apps[name];
  if (app !== undefined) return app;
  const n = name.replace(/^app/, '');
  throw new UserbotsError('userbots.app_missing', `The account signed in under Telegram app ${name}, and TELEGRAM_APP${n}_ID and TELEGRAM_APP${n}_HASH are not set.`);
}

/**
 * The route of account `id`. An exit over which Telegram gives no answer is reported as bad. Throws
 * `userbots.app_missing` and `userbots.exit.none`.
 */
export async function routeOf(deps: UserbotsDeps, account: { id: string; app: string; country: string | null }): Promise<Route> {
  const app = appOf(deps, account.app);
  const exit = await deps.exits().of(account.id, account.country);
  const { connect, passwordProof } = deps.transport();
  const options = { ...(exit === undefined ? {} : { proxy: exit.url }), ...(deps.log === undefined ? {} : { logger: deps.log }) };

  async function watched<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (err) {
      if (exit !== undefined && gaveNoAnswer(err)) await exit.failed();
      throw err;
    }
  }

  const open: ConnectLink = connect ?? connectLink;
  // `loginSteps` warns about an old GramJS only when it opens the real link itself.
  const steps = loginSteps(app, { ...options, ...(connect === undefined ? {} : { connect }), ...(passwordProof === undefined ? {} : { passwordProof }) });
  return {
    connect: (session) => watched(() => open(app, session, options)),
    signIn: (step) => watched(() => step(steps)),
  };
}
