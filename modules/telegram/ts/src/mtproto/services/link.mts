// One MTProto connection of a user account, with plain requests and plain answers. Every wait has a
// deadline: GramJS sets none, and a request on a dead socket stays pending for ever.
import { type Clock, LaunchwrightError, type Logger, messageOf, systemClock } from '@launchwrighthq/kernel';
import type { TelegramApp } from './apps.mts';
import { baseLogger, fromGram, type GramJsClient, type GramJsLibrary, gramRequest, loadGramJs, SILENT, socksProxy, type TelegramObject } from './gramjs.mts';

/** Two connect attempts of GramJS with its retry delay of 1 s fit in it. */
const CONNECT_DEADLINE_MS = 15_000;
const REQUEST_DEADLINE_MS = 10_000;
const CLOSE_DEADLINE_MS = 5_000;

/** A connected user account. */
export interface TelegramLink {
  /**
   * Sends one request and gives its answer. `method` is a request class of the schema, such as
   * `contacts.ResolveUsername`. A peer in `params` is an input object with its access hash. Throws
   * `TelegramCallError`.
   */
  invoke<T = TelegramObject>(method: string, params?: Record<string, unknown>): Promise<T>;
  /** The session string to store. It gives full access to the account. */
  save(): string;
  /** Closes the connection. It never throws: a close that fails or takes too long is logged. */
  close(): Promise<void>;
}

/** What a failed call knows about the answer of Telegram. */
export interface TelegramFailure {
  telegram?: string | null;
  seconds?: number | null;
  dc?: number | null;
  cause?: unknown;
}

/**
 * A request or a connect that failed. `telegram` is the error name of Telegram, such as `FLOOD_WAIT`
 * or `AUTH_KEY_UNREGISTERED`. It is null when Telegram gave no answer.
 */
export class TelegramCallError extends LaunchwrightError {
  readonly telegram: string | null;
  /** The wait of a flood error, in seconds. */
  readonly seconds: number | null;
  /** The data centre that holds the file, for `FILE_MIGRATE`. */
  readonly dc: number | null;

  constructor(code: string, message: string, { telegram = null, seconds = null, dc = null, cause }: TelegramFailure = {}) {
    super(code, message, { ...(cause === undefined ? {} : { cause }), context: { telegram, seconds, ...(dc === null ? {} : { dc }) } });
    this.telegram = telegram;
    this.seconds = seconds;
    this.dc = dc;
  }
}

/** The GramJS errors that carry the error name of Telegram in their class only. */
const NAME_OF_CLASS: Readonly<Record<string, string>> = {
  FloodWaitError: 'FLOOD_WAIT',
  FloodTestPhoneWaitError: 'FLOOD_WAIT',
  SlowModeWaitError: 'SLOWMODE_WAIT',
  FileMigrateError: 'FILE_MIGRATE',
};

function callError(code: string, what: string, cause: unknown): TelegramCallError {
  if (cause instanceof TelegramCallError) return cause;
  const { errorMessage, seconds, newDc } = (cause ?? {}) as { errorMessage?: unknown; seconds?: unknown; newDc?: unknown };
  const named = cause instanceof Error ? NAME_OF_CLASS[cause.constructor.name] : undefined;
  const telegram = named ?? (typeof errorMessage === 'string' ? errorMessage : null);
  const reason = telegram === null ? `got no answer of Telegram: ${messageOf(cause)}` : `failed with ${telegram}`;
  return new TelegramCallError(code, `${what} ${reason}`, { telegram, seconds: typeof seconds === 'number' ? seconds : null, dc: typeof newDc === 'number' ? newDc : null, cause });
}

async function within<T>(work: Promise<T>, ms: number, what: string, clock: Clock): Promise<T> {
  const done = new AbortController();
  const late = clock.sleep(ms, done.signal).then((): never => {
    throw new TelegramCallError('telegram.mtproto.timeout', `${what} got no answer within ${ms / 1000} s`);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    done.abort();
  }
}

export interface LinkOptions {
  /** A SOCKS5 proxy as `socks5://[user:password@]host:port`. */
  proxy?: string;
  /** Gets a warning when a close fails. GramJS itself logs nothing. */
  logger?: Logger;
  /** Loads GramJS. Tests pass a fake. */
  loader?: () => Promise<GramJsLibrary>;
  clock?: Clock;
}

/** Opens a link. `connectLink` is the real one, and `@launchwrighthq/telegram/testing` has a fake. */
export type ConnectLink = (app: TelegramApp, session: string, opts?: LinkOptions) => Promise<TelegramLink>;

function closer(client: GramJsClient, clock: Clock, logger: Logger | undefined): () => Promise<void> {
  return async () => {
    try {
      await within(client.destroy ? client.destroy() : client.disconnect(), CLOSE_DEADLINE_MS, 'The close', clock);
    } catch (err) {
      logger?.warn('telegram.mtproto.close', { reason: messageOf(err) });
    }
  };
}

function openClient(lib: GramJsLibrary, app: TelegramApp, session: string, proxy: string | undefined): GramJsClient {
  const options = {
    connectionRetries: 2,
    autoReconnect: false,
    floodSleepThreshold: 0,
    baseLogger: baseLogger(SILENT),
    ...(proxy === undefined ? {} : { proxy: socksProxy(proxy) }),
  };
  let stored: unknown;
  try {
    stored = new lib.StringSession(session);
  } catch (cause) {
    throw new LaunchwrightError('telegram.mtproto.session', 'The session is not a GramJS session string.', { cause });
  }
  return new lib.TelegramClient(stored, app.apiId, app.apiHash, options);
}

/** GramJS `UpdateConnectionState.broken`: the server answered that it does not know the auth key of the session. */
const BROKEN_KEY = 0;

/**
 * Rejects when the server has forgotten the key of the session. GramJS then keeps each request
 * pending and throws nothing, and the entity store of the session is the first that hears of it.
 */
function forgottenKey(client: GramJsClient): Promise<never> {
  const { session } = client;
  const store = session.processEntities?.bind(session);
  const lost = new Promise<never>((_done, fail) => {
    session.processEntities = (update) => {
      const { state, className } = (update ?? {}) as { state?: unknown; className?: unknown };
      if (state === BROKEN_KEY && className === undefined) {
        fail(new TelegramCallError('telegram.mtproto.key', 'Telegram does not know the key of this session.', { telegram: 'AUTH_KEY_UNREGISTERED' }));
      }
      return store?.(update);
    };
  });
  // It can fail while no request waits for it, and that is no unhandled rejection.
  void Promise.allSettled([lost]);
  return lost;
}

/**
 * Connects an account under `app`. An empty `session` opens a new one for a sign-in. A connect ends
 * after 15 s, a request after 10 s and a close after 5 s. A flood wait throws, and never sleeps.
 */
export const connectLink: ConnectLink = async (app, session, opts = {}) => {
  const lib = await (opts.loader ?? loadGramJs)();
  const clock = opts.clock ?? systemClock;
  const client = openClient(lib, app, session, opts.proxy);
  const close = closer(client, clock, opts.logger);
  const lost = forgottenKey(client);
  try {
    // GramJS answers false when every attempt failed.
    const connected = await within(Promise.race([client.connect(), lost]), CONNECT_DEADLINE_MS, 'The connect', clock);
    if (connected === false) throw new TelegramCallError('telegram.mtproto.connect', 'The connect failed: Telegram is not reachable.');
  } catch (err) {
    await close();
    throw callError('telegram.mtproto.connect', 'The connect', err);
  }
  return {
    async invoke<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
      const request = gramRequest(lib, method, params);
      try {
        return fromGram(await within(Promise.race([client.invoke(request), lost]), REQUEST_DEADLINE_MS, method, clock)) as T;
      } catch (err) {
        throw callError('telegram.mtproto.call', method, err);
      }
    },
    save: () => String(client.session.save()),
    close,
  };
};

/** The link with a list of request classes. Any other class throws `telegram.mtproto.method` before it is sent. */
export function allowOnly(link: TelegramLink, methods: Iterable<string>): TelegramLink {
  const allowed = new Set(methods);
  return {
    async invoke<T>(method: string, params?: Record<string, unknown>): Promise<T> {
      if (!allowed.has(method)) throw new LaunchwrightError('telegram.mtproto.method', `The request ${method} is not on the list of this link.`, { context: { method } });
      return link.invoke<T>(method, params);
    },
    save: () => link.save(),
    close: () => link.close(),
  };
}

/** The account of a session. */
export interface TelegramMe {
  /** The user id, in decimal digits. */
  id: string;
  username: string | null;
  firstName: string | null;
}

/** The account of a `User` answer, or undefined for any other value. */
export function meOf(user: unknown): TelegramMe | undefined {
  const u = user as { className?: unknown; id?: unknown; username?: unknown; firstName?: unknown } | undefined;
  if (u?.className !== 'User' || u.id === undefined) return undefined;
  return { id: String(u.id), username: typeof u.username === 'string' ? u.username : null, firstName: typeof u.firstName === 'string' ? u.firstName : null };
}

/** Reads the account of the session with one `users.GetUsers`, which proves that the session works. */
export async function readSelf(link: TelegramLink): Promise<TelegramMe> {
  const [user] = await link.invoke<unknown[]>('users.GetUsers', { id: [{ className: 'InputUserSelf' }] });
  const me = meOf(user);
  if (me === undefined) throw new LaunchwrightError('telegram.mtproto.self', 'Telegram gave no account for the session.');
  return me;
}
