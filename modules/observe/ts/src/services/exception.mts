import { randomUUID } from 'node:crypto';
import { type Clock, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import type { ErrorContext, ExceptionInfo } from '../drivers/errors/contract.mts';
import { PACKAGE_VERSION } from './package.mts';
import { isSecretParam, redact } from './redact.mts';
import { scrubValue } from './scrub.mts';

/** The most causes that an event lists after the thrown error. */
const MAX_CAUSES = 5;

/** An error event in the Sentry event format. Every tracker builds this shape. */
export interface ErrorEvent {
  event_id: string;
  timestamp: string;
  platform: string;
  level: string;
  environment?: string;
  release?: string;
  server_name?: string;
  exception: { values: Array<{ type: string; value: string; stacktrace?: { frames: ExceptionInfo['frames'] } }> };
  tags: Record<string, string>;
  extra: Record<string, unknown>;
  user?: Record<string, unknown>;
  request?: Record<string, unknown>;
  sdk: { name: string; version: string };
}

/** A new event id: 32 lower-case hex characters. */
export function eventId(): string {
  return randomUUID().replaceAll('-', '');
}

const FRAME = /^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?$/;

/** Parses a V8 stack into frames, the oldest call first. */
export function parseStack(stack: string | undefined): ExceptionInfo['frames'] {
  if (!stack) return [];
  const frames: ExceptionInfo['frames'] = [];
  for (const line of stack.split('\n')) {
    const m = FRAME.exec(line);
    if (!m) continue;
    frames.push({
      ...(m[1] ? { function: m[1] } : {}),
      filename: m[2] as string,
      lineno: Number(m[3]),
      colno: Number(m[4]),
    });
  }
  return frames.reverse();
}

function info(error: unknown): ExceptionInfo {
  if (error instanceof Error) {
    return { type: error.name, value: error.message, frames: parseStack(error.stack) };
  }
  // A thrown non-Error value becomes text here, so drop and redact its keys before it is a string.
  const text = typeof error === 'string' ? error : JSON.stringify(scrubValue(redact(error), { dropKeys: true }));
  return { type: 'Error', value: text ?? String(error), frames: [] };
}

/** The exception chain: the oldest cause first, the thrown error last, as Sentry expects. */
export function exceptionChain(error: unknown): ExceptionInfo[] {
  const chain: ExceptionInfo[] = [];
  const seen = new Set<unknown>();
  for (let e: unknown = error; e !== undefined && !seen.has(e) && chain.length <= MAX_CAUSES; ) {
    seen.add(e);
    chain.push(info(e));
    e = e instanceof Error ? e.cause : undefined;
  }
  return chain.reverse();
}

export interface EventOptions {
  platform: string;
  environment?: string | undefined;
  release?: string | undefined;
  serverName?: string | undefined;
  /** The time source of `timestamp`. Default: `systemClock`. */
  clock?: Clock;
}

/**
 * Builds a redacted and scrubbed error event. A LaunchwrightError adds the tag `error.code` and
 * its context as `extra.errorContext`. `redact` replaces the value of each secret key. Then
 * `scrubValue` removes URL passwords, bearer values and bot tokens from every string and drops
 * the keys of `DROPPED_KEYS` (row values of a database error), so no driver sees them. A URL keeps
 * its query, and only the value of a secret parameter is hidden.
 */
export function buildEvent(error: unknown, context: ErrorContext = {}, opts: EventOptions = { platform: 'node' }): ErrorEvent {
  const tags: Record<string, string> = { ...context.tags };
  const extra: Record<string, unknown> = { ...context.extra };
  if (error instanceof LaunchwrightError) {
    tags['error.code'] = error.code;
    if (Object.keys(error.context).length > 0) extra.errorContext = error.context;
  }
  const event: ErrorEvent = {
    event_id: eventId(),
    timestamp: (opts.clock ?? systemClock).date().toISOString(),
    platform: opts.platform,
    level: context.level ?? 'error',
    ...(opts.environment ? { environment: opts.environment } : {}),
    ...(opts.release ? { release: opts.release } : {}),
    ...(opts.serverName ? { server_name: opts.serverName } : {}),
    exception: {
      values: exceptionChain(error).map((e) => ({
        type: e.type,
        value: e.value,
        ...(e.frames.length > 0 ? { stacktrace: { frames: e.frames } } : {}),
      })),
    },
    tags,
    extra,
    ...(context.user ? { user: { ...context.user } } : {}),
    ...(context.request ? { request: { ...context.request } } : {}),
    sdk: { name: 'launchwright.observe', version: PACKAGE_VERSION },
  };
  return scrubValue(redact(event), { dropKeys: true, secretParam: isSecretParam });
}
