// The MTProto user client: a thin wrapper over GramJS, for the work that the Bot API cannot do (a
// user account that reads a channel). GramJS is an optional dependency: it loads on first use, and a
// project that never calls `connectUserClient` does not need it. The session string is a secret:
// keep it in the token vault or `secrets`.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { baseLogger, type GramJsClient, type GramJsLogger, type GramJsModule, loadGramJs, socksProxy } from './gramjs.mts';

/** The window of `UserClient.history`: the GramJS `getMessages` parameters it passes on. */
export interface HistoryOptions {
  limit?: number;
  /** Only messages with a greater id. */
  minId?: number;
  /** Only messages with a smaller id. */
  maxId?: number;
  /** Unix seconds. With `reverse`, messages from this date on. */
  offsetDate?: number;
  /** Oldest first. */
  reverse?: boolean;
}

export interface UserClientOptions {
  /** From my.telegram.org. */
  apiId: number;
  apiHash: string;
  /** A GramJS string session of a signed-in account. */
  session: string;
  connectionRetries?: number;
  /** GramJS sleeps through a flood wait of this many seconds or less, and throws a longer one. Default of GramJS: 60. */
  floodSleepThreshold?: number;
  /** GramJS opens a lost connection again. Default of GramJS: true. */
  autoReconnect?: boolean;
  /** Gets the log lines of GramJS. Without it, GramJS prints to the console. */
  logger?: GramJsLogger;
  /**
   * A SOCKS5 proxy as `socks5://[user:password@]host:port`. An account that always dials through one
   * exit keeps that address for Telegram. It is a secret when it holds a password.
   */
  proxy?: string;
  /** Loads GramJS. Tests pass a fake. */
  loader?: () => Promise<GramJsModule>;
}

export class UserClient {
  private constructor(readonly raw: GramJsClient) {}

  /** Connects with a saved session. `loginSteps` signs an account in. */
  static async connect(opts: UserClientOptions): Promise<UserClient> {
    if (!Number.isInteger(opts.apiId) || opts.apiId <= 0 || opts.apiHash === '') {
      throw new LaunchwrightError('telegram.mtproto.config', 'The user client needs apiId and apiHash from my.telegram.org.', { context: { key: 'apiId' } });
    }
    const proxy = opts.proxy === undefined ? undefined : socksProxy(opts.proxy);
    const gram = await (opts.loader ?? loadGramJs)();
    const client = new gram.TelegramClient(new gram.StringSession(opts.session), opts.apiId, opts.apiHash, {
      connectionRetries: opts.connectionRetries ?? 5,
      ...(opts.floodSleepThreshold === undefined ? {} : { floodSleepThreshold: opts.floodSleepThreshold }),
      ...(opts.autoReconnect === undefined ? {} : { autoReconnect: opts.autoReconnect }),
      ...(opts.logger === undefined ? {} : { baseLogger: baseLogger(opts.logger) }),
      ...(proxy ? { proxy } : {}),
    });
    try {
      await client.connect();
    } catch (cause) {
      throw new LaunchwrightError('telegram.mtproto.connect', 'The MTProto user client cannot connect.', { cause });
    }
    return new UserClient(client);
  }

  me(): Promise<unknown> {
    return this.raw.getMe();
  }

  sendMessage(peer: string | number, text: string): Promise<unknown> {
    return this.raw.sendMessage(peer, { message: text });
  }

  /**
   * Reads messages of a chat (read-only). GramJS pages through `messages.getHistory`.
   * `reverse: true` gives the oldest message first, from `minId` or `offsetDate` on.
   */
  async history(peer: string | number, opts: HistoryOptions = {}): Promise<unknown[]> {
    return [...(await this.raw.getMessages(peer, { ...opts }))];
  }

  /** Reads the messages with these ids (read-only). A missing message is absent from the result. */
  async messages(peer: string | number, ids: number[]): Promise<unknown[]> {
    const found = await this.raw.getMessages(peer, { ids });
    return [...found].filter((m) => m !== undefined && m !== null);
  }

  /** Downloads the media of a message into memory (read-only). Throws `telegram.mtproto.download`. */
  async downloadMedia(message: unknown): Promise<Uint8Array> {
    let data: unknown;
    try {
      data = await this.raw.downloadMedia(message, {});
    } catch (cause) {
      throw new LaunchwrightError('telegram.mtproto.download', 'The MTProto user client cannot download the media of a message.', { cause });
    }
    if (!(data instanceof Uint8Array)) {
      throw new LaunchwrightError('telegram.mtproto.download', 'The message has no media to download.', { context: { result: typeof data } });
    }
    return data;
  }

  /** The session string to store again: GramJS can renew the auth key. */
  session(): string {
    return String(this.raw.session.save());
  }

  async close(): Promise<void> {
    await this.raw.disconnect();
  }
}

/** Connects a user client. */
export function connectUserClient(opts: UserClientOptions): Promise<UserClient> {
  return UserClient.connect(opts);
}
