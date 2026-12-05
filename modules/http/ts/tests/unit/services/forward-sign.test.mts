import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ACTOR_HEADER, ACTOR_SIG_HEADER, actorHeaders, encodeActor, FORWARD_KEY_MIN, forwardActor, signActor } from '../../../src/index.mts';

interface VectorActor {
  userId: string;
  sessionId: string | null;
  tenantId: string | null;
  via?: string;
  scopes?: string[];
}

interface Vector {
  key: string;
  t: number;
  method: string;
  path: string;
  cases: Array<{ name: string; actor: VectorActor; header: string; signature: string }>;
  viaCases: Array<{ name: string; actor: VectorActor; header: string; signature: string }>;
}

const VECTOR = JSON.parse(readFileSync(new URL('../../../../fixtures/golden/forward/actor-signature.json', import.meta.url), 'utf8')) as Vector;
const KEY = 'k'.repeat(FORWARD_KEY_MIN);
const SESSION_ACTOR = { id: 'u1', userId: 'u1', tenantId: 't1', sessionId: 's1', via: 'session' };

function hmac(message: string): string {
  return createHmac('sha256', KEY).update(message).digest('hex');
}

const KEY_ACTOR = { id: 'u1', userId: 'u1', tenantId: 't1', via: 'api-key', scopes: ['reports:read'], scopeLeaves: ['reports.read'], keyId: 'k1' };

describe('forwardActor', () => {
  it('keeps the user, session and tenant ids and the via of a session actor', () => {
    expect(forwardActor(SESSION_ACTOR)).toEqual({ userId: 'u1', sessionId: 's1', tenantId: 't1', via: 'session' });
  });

  it('gives an api key actor the scope leaves as its scopes', () => {
    expect(forwardActor(KEY_ACTOR)).toEqual({ userId: 'u1', sessionId: null, tenantId: 't1', via: 'api-key', scopes: ['reports.read'] });
  });

  it('refuses an api key actor without scope leaves', () => {
    const actor = { ...KEY_ACTOR, scopeLeaves: undefined };
    expect(() => forwardActor(actor)).toThrow(expect.objectContaining({ code: 'http.forward.scopes' }));
  });

  it('gives null for the fields that an actor does not have', () => {
    expect(forwardActor({ id: 'key-7' })).toEqual({ userId: 'key-7', sessionId: null, tenantId: null });
  });
});

describe('encodeActor', () => {
  it('encodes the actor fields as base64url JSON', () => {
    const value = encodeActor(SESSION_ACTOR);
    expect(JSON.parse(Buffer.from(value, 'base64url').toString('utf8'))).toEqual({ userId: 'u1', sessionId: 's1', tenantId: 't1', via: 'session' });
  });
});

describe('actorHeaders: the shared via and scope vector that the Python tests verify', () => {
  it.each(VECTOR.viaCases.map((c) => [c.name, c] as const))('gives the header and the signature of %s', (_name, c) => {
    const { scopes, ...fields } = c.actor;
    const actor = { id: c.actor.userId, ...fields, ...(scopes !== undefined ? { scopes: ['raw'], scopeLeaves: scopes } : {}) };
    expect(actorHeaders(VECTOR.key, VECTOR.t * 1000, VECTOR.method, VECTOR.path, actor)).toEqual({ [ACTOR_HEADER]: c.header, [ACTOR_SIG_HEADER]: c.signature });
  });
});

describe('signActor', () => {
  it('signs the time, method, path and actor value with HMAC-SHA256', () => {
    const sig = signActor(KEY, 1_763_251_200, 'post', '/api/items?x=1', 'abc');
    expect(sig).toBe(`t=1763251200,v1=${hmac('1763251200\nPOST\n/api/items?x=1\nabc')}`);
  });

  it('refuses a key shorter than the minimum', () => {
    expect(() => signActor('k'.repeat(FORWARD_KEY_MIN - 1), 1_763_251_200, 'GET', '/api/me', '')).toThrow(expect.objectContaining({ code: 'http.forward.key' }));
  });

  it('labels the same message v2 for an actor with scopes', () => {
    const sig = signActor(KEY, 1_763_251_200, 'post', '/api/items?x=1', 'abc', 'v2');
    expect(sig).toBe(`t=1763251200,v2=${hmac('1763251200\nPOST\n/api/items?x=1\nabc')}`);
  });
});

describe('actorHeaders: the shared vector that the Python tests verify', () => {
  it.each(VECTOR.cases.map((c) => [c.name, c] as const))('gives the header and the signature of %s', (_name, c) => {
    const actor = { id: c.actor.userId, ...c.actor };
    expect(actorHeaders(VECTOR.key, VECTOR.t * 1000, VECTOR.method, VECTOR.path, actor)).toEqual({ [ACTOR_HEADER]: c.header, [ACTOR_SIG_HEADER]: c.signature });
  });
});

describe('actorHeaders', () => {
  it('sends the actor and its signature in whole seconds', () => {
    const headers = actorHeaders(KEY, 1_763_251_200_900, 'GET', '/api/me', SESSION_ACTOR);
    const value = encodeActor(SESSION_ACTOR);
    expect(headers).toEqual({ [ACTOR_HEADER]: value, [ACTOR_SIG_HEADER]: `t=1763251200,v1=${hmac(`1763251200\nGET\n/api/me\n${value}`)}` });
  });

  it('signs an empty actor value for a request without an actor', () => {
    expect(actorHeaders(KEY, 1_763_251_200_000, 'GET', '/api/open', undefined)).toEqual({
      [ACTOR_SIG_HEADER]: `t=1763251200,v1=${hmac('1763251200\nGET\n/api/open\n')}`,
    });
  });
});
