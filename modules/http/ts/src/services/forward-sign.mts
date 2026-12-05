// The signed actor header of a forward route.
// `launchwright.http.services.actor` checks it.
import { createHmac } from 'node:crypto';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { Actor } from './context.mts';

export const ACTOR_HEADER = 'x-lw-actor';
export const ACTOR_SIG_HEADER = 'x-lw-actor-sig';
/** The shortest signing key, in characters. Python `FORWARD_KEY_MIN` has the same value. */
export const FORWARD_KEY_MIN = 32;

/** The `via` of an API key actor, as the api-key guard of the `api` module sets it. */
export const API_KEY_VIA = 'api-key';

/** The label of the signature: `v2` for an actor with `scopes`, so a verifier of 0.6 refuses it. */
export type SignatureVersion = 'v1' | 'v2';

/**
 * The actor fields that the app process gets. A field that the actor does not have is null, such
 * as `sessionId` of an actor without a session. `via` is the guard that made the actor, when it
 * says. `scopes` holds the permission leaves of an API key, and only an API key actor has it.
 */
export interface ForwardActor {
  readonly userId: string;
  readonly sessionId: string | null;
  readonly tenantId: string | null;
  readonly via?: string;
  readonly scopes?: readonly string[];
}

function text(v: unknown): string | null {
  return typeof v === 'string' ? v : null;
}

/** The leaves of an API key actor: `scopeLeaves`, which the api-key guard sets through the scope aliases. */
function scopeLeaves(actor: Actor): readonly string[] {
  const leaves = actor['scopeLeaves'];
  if (!Array.isArray(leaves) || !leaves.every((l) => typeof l === 'string')) {
    throw new LaunchwrightError('http.forward.scopes', 'An API key actor reached a forward route without scopeLeaves; the api-key guard of the api module sets them', {
      context: { userId: text(actor['userId']) ?? actor.id },
    });
  }
  return leaves as string[];
}

/**
 * The fields of `actor` for the app process. `userId` falls back to `id`. An API key actor
 * carries its `scopeLeaves` as `scopes`, and throws `http.forward.scopes` without them, so a key
 * never reaches the app process with every right of its user.
 */
export function forwardActor(actor: Actor): ForwardActor {
  const via = text(actor['via']);
  const base = { userId: text(actor['userId']) ?? actor.id, sessionId: text(actor['sessionId']), tenantId: text(actor['tenantId']) };
  if (via === null) return base;
  return via === API_KEY_VIA ? { ...base, via, scopes: scopeLeaves(actor) } : { ...base, via };
}

function encode(fields: ForwardActor): string {
  return Buffer.from(JSON.stringify(fields), 'utf8').toString('base64url');
}

/** The value of `x-lw-actor`: base64url of the JSON of `forwardActor`. */
export function encodeActor(actor: Actor): string {
  return encode(forwardActor(actor));
}

/**
 * The value of `x-lw-actor-sig`: `t=<seconds>,<version>=<hex HMAC-SHA256>` over
 * `<t>\n<METHOD>\n<path>\n<actor value>`. Throws `http.forward.key` for a key shorter than `FORWARD_KEY_MIN`.
 */
export function signActor(key: string, seconds: number, method: string, path: string, actorValue: string, version: SignatureVersion = 'v1'): string {
  if (key.length < FORWARD_KEY_MIN) {
    throw new LaunchwrightError('http.forward.key', `The forward signing key must be ${FORWARD_KEY_MIN} characters or more`, { context: { length: key.length } });
  }
  const mac = createHmac('sha256', key).update(`${seconds}\n${method.toUpperCase()}\n${path}\n${actorValue}`, 'utf8').digest('hex');
  return `t=${seconds},${version}=${mac}`;
}

/**
 * The actor headers of one forwarded request. A request with no actor gets only the signature,
 * over an empty actor value, so the app process still knows that the request passed Node. An
 * actor with `scopes` signs under `v2`.
 */
export function actorHeaders(key: string, nowMs: number, method: string, path: string, actor: Actor | undefined): Record<string, string> {
  const fields = actor === undefined ? undefined : forwardActor(actor);
  const value = fields === undefined ? '' : encode(fields);
  const sig = signActor(key, Math.floor(nowMs / 1000), method, path, value, fields?.scopes === undefined ? 'v1' : 'v2');
  return fields === undefined ? { [ACTOR_SIG_HEADER]: sig } : { [ACTOR_HEADER]: value, [ACTOR_SIG_HEADER]: sig };
}
