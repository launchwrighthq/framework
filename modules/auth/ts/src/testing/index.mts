// Test helpers of `auth`: the AuthMethod contract suite (contract.mts), an in-memory challenge
// store, a method context, and the signers for Mini App `initData`.
import { createHmac, generateKeyPairSync, type KeyObject, sign } from 'node:crypto';
import { HttpError } from '@launchwrighthq/http';
import { type Clock, safeEqual, systemClock } from '@launchwrighthq/kernel';
import { initDataCheckString } from '@launchwrighthq/kernel/crypto';
import {
  type ChallengeOptions,
  type ChallengeStore,
  type CodeUse,
  type Delivery,
  type LinkUse,
  type MethodContext,
  type PasswordStore,
} from '../drivers/method/contract.mts';
import { hmacHex } from '../services/crypto.mts';

export { FakeMethod } from '../drivers/method/fake.mts';
export { FakeSecondFactor } from '../drivers/second-factor/fake.mts';
export { methodContract, type MethodHarness, methodHarness } from './contract.mts';
export { type FoldCall, type FoldCase, foldContext, foldTwice, type RecordingFoldHook, recordingFoldHook, type RecordingOptions } from './fold.mts';
export { secondFactorContract, type SecondFactorHarness, secondFactorHarness } from './second-factor.mts';

/** Challenges and password hashes in memory, with the rules of `DbChallengeStore`. */
export class MemoryChallengeStore implements ChallengeStore, PasswordStore {
  constructor(private readonly clock: Clock = systemClock) {}

  readonly links = new Map<string, { tenantId: string; email: string; expiresAt: Date; usedAt: Date | null; visitorId: string | null; codeHash?: string }>();
  readonly codes: Array<{ tenantId: string; email: string; codeHash: string; expiresAt: Date; attempts: number; usedAt: Date | null; visitorId: string | null }> = [];
  readonly passwords = new Map<string, string>();

  async saveLink(tenantId: string, email: string, tokenHash: string, expiresAt: Date, opts: ChallengeOptions = {}): Promise<void> {
    this.links.set(tokenHash, { tenantId, email, expiresAt, usedAt: null, visitorId: opts.visitorId ?? null });
  }

  async useLink(tenantId: string, tokenHash: string, now: Date): Promise<LinkUse> {
    const row = this.links.get(tokenHash);
    if (row === undefined || row.tenantId !== tenantId) return { ok: false, reason: 'unknown' };
    if (row.usedAt !== null) return { ok: false, reason: 'used' };
    if (row.expiresAt <= now) return { ok: false, reason: 'expired' };
    row.usedAt = now;
    for (const c of this.codes) if (c.tenantId === tenantId && c.codeHash === row.codeHash && c.usedAt === null) c.usedAt = now;
    return { ok: true, email: row.email, visitorId: row.visitorId };
  }

  async saveCode(tenantId: string, email: string, codeHash: string, expiresAt: Date, opts: ChallengeOptions & { linkHash?: string } = {}): Promise<void> {
    for (const c of this.codes) if (c.tenantId === tenantId && c.email === email && c.usedAt === null) c.usedAt = this.clock.date();
    for (const l of this.links.values()) if (l.tenantId === tenantId && l.email === email && l.codeHash !== undefined) l.usedAt ??= this.clock.date();
    const visitorId = opts.visitorId ?? null;
    this.codes.push({ tenantId, email, codeHash, expiresAt, attempts: 0, usedAt: null, visitorId });
    if (opts.linkHash !== undefined) this.links.set(opts.linkHash, { tenantId, email, expiresAt, usedAt: null, visitorId, codeHash });
  }

  async useCode(tenantId: string, email: string, codeHash: string, now: Date, maxAttempts: number): Promise<CodeUse> {
    const c = this.codes.findLast((x) => x.tenantId === tenantId && x.email === email && x.usedAt === null);
    if (c === undefined) return { ok: false, reason: 'none' };
    if (c.expiresAt <= now) return { ok: false, reason: 'expired' };
    if (c.attempts >= maxAttempts) return { ok: false, reason: 'locked' };
    c.attempts += 1;
    if (safeEqual(c.codeHash, codeHash)) {
      c.usedAt = now;
      for (const l of this.links.values()) if (l.tenantId === tenantId && l.codeHash === codeHash) l.usedAt ??= now;
      return { ok: true, visitorId: c.visitorId };
    }
    if (c.attempts >= maxAttempts) {
      c.usedAt = now;
      return { ok: false, reason: 'locked' };
    }
    return { ok: false, reason: 'wrong' };
  }

  async hashOf(tenantId: string, email: string): Promise<string | null> {
    return this.passwords.get(`${tenantId}:${email}`) ?? null;
  }

  async rehash(tenantId: string, email: string, hash: string): Promise<void> {
    this.passwords.set(`${tenantId}:${email}`, hash);
  }
}

export const TEST_TENANT = '0190f0f0-0000-7000-8000-0000000000aa';
export const TEST_SECRET = 'test-secret-test-secret-test-secret-00';

/** A method context for tests. Deliveries go into `deliveries`; `limit` counts but never refuses unless `limits` is set. */
export function testMethodContext(opts: { now?: () => Date; ip?: string; limits?: boolean } = {}): MethodContext & {
  store: MemoryChallengeStore;
  deliveries: Delivery[];
  hits: Map<string, number>;
} {
  const store = new MemoryChallengeStore();
  const deliveries: Delivery[] = [];
  const hits = new Map<string, number>();
  const seen = new Set<string>();
  return {
    tenantId: TEST_TENANT,
    ip: opts.ip ?? '203.0.113.7',
    locale: 'en',
    origin: 'https://app.example.com',
    linkUrl: 'https://app.example.com/auth/magic-link/{token}',
    callbackUrl: 'https://app.example.com/auth/oidc/test/callback',
    now: opts.now ?? (() => systemClock.date()),
    challenges: store,
    passwords: store,
    store,
    deliveries,
    hits,
    async deliver(d) {
      deliveries.push(d);
    },
    async limit(bucket, rate, key) {
      const k = `${bucket}:${key}`;
      const n = (hits.get(k) ?? 0) + 1;
      hits.set(k, n);
      const limit = Number(rate.split('/')[0]);
      if (opts.limits === true && n > limit) throw new HttpError(429, 'auth.rate.limited', 'Too many attempts');
    },
    async once(key) {
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    },
    hmac: (value) => hmacHex(TEST_SECRET, value),
  };
}

/** Signs `initData` fields the way Telegram does. For tests only. */
export function signInitData(fields: Record<string, string>, botToken: string): string {
  const params = new URLSearchParams(fields);
  const key = createHmac('sha256', 'WebAppData').update(botToken).digest();
  params.set('hash', hmacHex(key, initDataCheckString(params)));
  return params.toString();
}

/** An Ed25519 key pair in the place of Telegram's: `publicHex` is the `signatureKey` of the method. */
export function initDataKeyPair(): { privateKey: KeyObject; publicHex: string } {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const der = publicKey.export({ format: 'der', type: 'spki' });
  return { privateKey, publicHex: der.subarray(der.length - 32).toString('hex') };
}

/**
 * Signs `initData` fields for bot `botId` the way Telegram signs for third-party use: an Ed25519
 * `signature` (base64url) with `privateKey`, beside a `hash` that no one checks. For tests only.
 */
export function signInitDataForBot(fields: Record<string, string>, botId: number, privateKey: KeyObject): string {
  const params = new URLSearchParams(fields);
  params.set('hash', '0'.repeat(64));
  const message = Buffer.from(`${botId}:WebAppData\n${initDataCheckString(params, ['hash', 'signature'])}`, 'utf8');
  params.set('signature', sign(null, message, privateKey).toString('base64url'));
  return params.toString();
}
