// The secret scrubber in the logger path: a Logger wrapper that strips a
// bot token, a Postgres URL and a bearer token from every line, so a log line never carries a
// secret. It reuses `redactToken` for the Bot API token shape.
import { LaunchwrightError, type Logger, messageOf } from '@launchwrighthq/kernel';
import { redactToken } from '../engine/services/errors.mts';

const REDACTED = '[redacted]';
/** A Postgres connection URL, which carries the password in its userinfo. */
const POSTGRES_URL = /postgres(?:ql)?:\/\/[^\s"']+/gi;
/** A `Bearer <token>` header value. */
const BEARER = /\b[Bb]earer\s+[A-Za-z0-9._~+/=-]+/g;

/**
 * Removes a bot token, a Postgres URL and a bearer token from a string. `token`, when given, is the
 * exact bot token to strip as well as the Bot API token shape.
 */
export function scrubSecrets(text: string, token?: string): string {
  return redactToken(text, token)
    .replace(POSTGRES_URL, REDACTED)
    .replace(BEARER, `Bearer ${REDACTED}`);
}

/** One line for a stored error: the code of a `LaunchwrightError` and the message, without a secret. */
export function errorLine(error: unknown): string {
  return scrubSecrets(error instanceof LaunchwrightError ? `${error.code}: ${messageOf(error)}` : messageOf(error));
}

/** Scrubs every string in a value, at any depth. A cycle becomes `[circular]`. */
function scrubValue(value: unknown, token: string | undefined, seen: WeakSet<object>): unknown {
  if (typeof value === 'string') return scrubSecrets(value, token);
  if (typeof value !== 'object' || value === null) return value;
  if (seen.has(value)) return '[circular]';
  seen.add(value);
  if (Array.isArray(value)) return value.map((item) => scrubValue(item, token, seen));
  if (value instanceof Error) {
    return {
      name: value.name,
      message: scrubSecrets(value.message, token),
      ...(value.stack !== undefined ? { stack: scrubSecrets(value.stack, token) } : {}),
      ...(value.cause !== undefined ? { cause: scrubValue(value.cause, token, seen) } : {}),
    };
  }
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) out[key] = scrubValue(item, token, seen);
  return out;
}

export interface ScrubLoggerOptions {
  /** The exact bot token to strip, besides the token shape. */
  token?: string;
}

/** Scrubs a log message and its fields before the inner logger writes them. */
function scrubFields(fields: object | undefined, token: string | undefined): object | undefined {
  return fields === undefined ? undefined : (scrubValue(fields, token, new WeakSet()) as object);
}

/**
 * Wraps a Logger so each line passes the secret scrubber. The message, the fields and a child's
 * bindings all lose a bot token, a Postgres URL and a bearer token before the inner logger writes.
 */
export function scrubLogger(inner: Logger, opts: ScrubLoggerOptions = {}): Logger {
  const token = opts.token;
  const emit = (level: 'debug' | 'info' | 'warn' | 'error', message: string, fields?: object): void => {
    inner[level](scrubSecrets(message, token), scrubFields(fields, token));
  };
  return {
    debug: (m, f) => emit('debug', m, f),
    info: (m, f) => emit('info', m, f),
    warn: (m, f) => emit('warn', m, f),
    error: (m, f) => emit('error', m, f),
    child: (bindings) => scrubLogger(inner.child(scrubFields(bindings, token) ?? {}), opts),
  };
}
