// The one file that touches the GramJS library: the loader, the logger that it gets and the
// conversion of its values. GramJS is an optional peer. `@launchwrighthq/gramjs` is GramJS on a
// current API layer, and the npm package `telegram` is the older upstream release.
import { LaunchwrightError, optionalPeer } from '@launchwrighthq/kernel';

/** GramJS on a current API layer. Telegram refuses a phone sign-in from the layer of `telegram`. */
export const GRAMJS_PACKAGE = '@launchwrighthq/gramjs';
/** The upstream npm release of GramJS. */
export const UPSTREAM_PACKAGE = 'telegram';

/** The part of a GramJS client that this module uses. */
export interface GramJsClient {
  connect(): Promise<unknown>;
  disconnect(): Promise<unknown>;
  /** Closes the client for good, its update loop too. `disconnect` keeps the loop. */
  destroy?(): Promise<unknown>;
  getMe(): Promise<unknown>;
  sendMessage(peer: unknown, params: { message: string }): Promise<unknown>;
  /** GramJS `getMessages`: history with `limit`, `minId`, `maxId`, `offsetDate`, `reverse`, or `ids`. */
  getMessages(peer: unknown, params: Record<string, unknown>): Promise<unknown[]>;
  /** GramJS `downloadMedia`: the bytes of the media of a message. */
  downloadMedia(message: unknown, params?: Record<string, unknown>): Promise<unknown>;
  invoke(request: unknown): Promise<unknown>;
  session: {
    save(): unknown;
    /** GramJS gives each update to it, the changes of the connection state too. */
    processEntities?(update: unknown): unknown;
  };
}

/** The part of the GramJS package that `UserClient` uses. */
export interface GramJsModule {
  TelegramClient: new (session: unknown, apiId: number, apiHash: string, opts: Record<string, unknown>) => GramJsClient;
  StringSession: new (session: string) => unknown;
}

/** The loaded GramJS package, with the parts that a `TelegramLink` needs. */
export interface GramJsLibrary extends GramJsModule {
  /** The npm package it came from: `@launchwrighthq/gramjs` or `telegram`. */
  packageName: string;
  /** The classes of the Telegram schema, by name and by namespace. */
  Api: Record<string, unknown>;
  /** A `long` of the schema. */
  toLong(value: bigint): unknown;
  /** The password proof of an `account.Password` answer. */
  computeCheck(answer: unknown, password: string): Promise<unknown>;
}

/** Imports a package by name. `loadGramJs` takes it, so a test can give a fake package. */
export type PackageImporter = (name: string) => Promise<unknown>;

/** The exports of the package that `loadGramJs` reads. */
interface GramJsExports {
  TelegramClient: GramJsModule['TelegramClient'];
  sessions: { StringSession: GramJsModule['StringSession'] };
  Api: Record<string, unknown>;
  helpers: { returnBigInt(value: bigint): unknown };
  password: { computeCheck: GramJsLibrary['computeCheck'] };
}

/**
 * Loads GramJS: `@launchwrighthq/gramjs` first, then `telegram`. Throws `telegram.mtproto.missing`
 * when the project has neither. The names stay in variables, so the compiler of a project without
 * the packages reads no specifier.
 */
export async function loadGramJs(importer: PackageImporter = (name) => import(name)): Promise<GramJsLibrary> {
  for (const packageName of [GRAMJS_PACKAGE, UPSTREAM_PACKAGE]) {
    const lib = await optionalPeer<GramJsExports>(packageName, () => importer(packageName) as Promise<GramJsExports>);
    if (lib === undefined) continue;
    return {
      packageName,
      TelegramClient: lib.TelegramClient,
      StringSession: lib.sessions.StringSession,
      Api: lib.Api,
      toLong: (value) => lib.helpers.returnBigInt(value),
      computeCheck: (answer, password) => lib.password.computeCheck(answer, password),
    };
  }
  throw new LaunchwrightError('telegram.mtproto.missing', `The mtproto submodule needs GramJS: add the npm package "${GRAMJS_PACKAGE}" to the project.`);
}

/** True when GramJS can load. */
export async function hasGramJs(): Promise<boolean> {
  return loadGramJs().then(
    () => true,
    () => false,
  );
}

/** Takes the log lines of GramJS. The `Logger` of the kernel fits. */
export interface GramJsLogger {
  debug(message: string): void;
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

const drop = (): void => undefined;
export const SILENT: GramJsLogger = { debug: drop, info: drop, warn: drop, error: drop };

/** The `baseLogger` option of GramJS. GramJS asks `canSend` only before it prints an error to the console itself. */
export function baseLogger(to: GramJsLogger): Record<string, unknown> {
  return {
    debug: (m: string) => to.debug(m),
    info: (m: string) => to.info(m),
    warn: (m: string) => to.warn(m),
    error: (m: string) => to.error(m),
    canSend: () => false,
    setLevel: drop,
  };
}

/** The GramJS proxy option of a `socks5://` URL. The error names no part of the URL, which can hold a password. */
export function socksProxy(url: string): { ip: string; port: number; socksType: 5; username?: string; password?: string } {
  let u: URL;
  try {
    u = new URL(url);
  } catch (cause) {
    throw new LaunchwrightError('telegram.mtproto.proxy', 'The proxy is not a URL. Write socks5://[user:password@]host:port.', { cause });
  }
  const port = Number(u.port);
  if (u.protocol !== 'socks5:' || u.hostname === '' || !Number.isInteger(port) || port <= 0) {
    throw new LaunchwrightError('telegram.mtproto.proxy', 'The proxy must be socks5://[user:password@]host:port.');
  }
  return {
    ip: u.hostname,
    port,
    socksType: 5,
    ...(u.username ? { username: decodeURIComponent(u.username) } : {}),
    ...(u.password ? { password: decodeURIComponent(u.password) } : {}),
  };
}

/**
 * A value of the Telegram schema as plain data. `className` names the constructor, such as
 * `InputPeerSelf` or `messages.ChannelMessages`. A `long` is a `bigint`, and `bytes` is a
 * `Uint8Array`. An optional field without a value is absent.
 */
export interface TelegramObject {
  readonly className: string;
  readonly [field: string]: unknown;
}

type SchemaClass = new (args: Record<string, unknown>) => { classType?: unknown; resolve?: unknown };

function schemaClass(lib: GramJsLibrary, name: string): SchemaClass {
  let at: unknown = lib.Api;
  for (const part of name.split('.')) at = at !== null && typeof at === 'object' && Object.hasOwn(at, part) ? (at as Record<string, unknown>)[part] : undefined;
  if (typeof at !== 'function') throw new LaunchwrightError('telegram.mtproto.class', `The Telegram schema of ${lib.packageName} has no ${name}.`, { context: { name } });
  return at as SchemaClass;
}

function gramFields(lib: GramJsLibrary, fields: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(fields)
      .filter(([key, value]) => key !== 'className' && value !== undefined && value !== null)
      .map(([key, value]) => [key, toGram(lib, value)]),
  );
}

/** Plain data as the values of GramJS. */
export function toGram(lib: GramJsLibrary, value: unknown): unknown {
  if (typeof value === 'bigint') return lib.toLong(value);
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (Array.isArray(value)) return value.map((v) => toGram(lib, v));
  if (value === null || typeof value !== 'object') return value;
  const { className } = value as { className?: unknown };
  if (typeof className !== 'string') throw new LaunchwrightError('telegram.mtproto.class', 'A Telegram object needs a className.', { context: { fields: Object.keys(value) } });
  return new (schemaClass(lib, className))(gramFields(lib, value as Record<string, unknown>));
}

/**
 * The GramJS request of `method`. GramJS turns a name or an id in a peer field into an input peer
 * with requests of its own, which no method list sees. The request here skips that step, so a peer
 * must be an input object, and GramJS sends exactly this request.
 */
export function gramRequest(lib: GramJsLibrary, method: string, params: Record<string, unknown>): unknown {
  const request = new (schemaClass(lib, method))(gramFields(lib, params));
  if (request.classType !== 'request') throw new LaunchwrightError('telegram.mtproto.class', `${method} is not a request of the Telegram schema.`, { context: { name: method } });
  request.resolve = async () => undefined;
  return request;
}

const isLong = (value: object): boolean => typeof (value as { toJSNumber?: unknown }).toJSNumber === 'function';

/** The values of GramJS as plain data. */
export function fromGram(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Uint8Array) return new Uint8Array(value);
  if (Array.isArray(value)) return value.map(fromGram);
  if (isLong(value)) return BigInt(String(value));
  const { className, originalArgs } = value as { className?: unknown; originalArgs?: Record<string, unknown> };
  if (typeof className !== 'string') return value;
  const fields = Object.entries(originalArgs ?? {})
    .filter(([key, v]) => v !== null && v !== undefined && !/^flags\d*$/.test(key))
    .map(([key, v]) => [key, fromGram(v)]);
  return { className, ...Object.fromEntries(fields) };
}
