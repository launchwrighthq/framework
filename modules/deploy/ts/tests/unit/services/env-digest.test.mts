import { describe, expect, it } from 'vitest';
import type { Release } from '../../../src/drivers/target/contract.mts';
import { releaseEnvDigest } from '../../../src/services/env-digest.mts';

/** The digest input needs only the services and the extra-env table, so a bare object stands in. */
const settings = { services: { web: { app: 'web' }, worker: { app: 'web', process: 'worker' } }, extraEnv: { cache: { REDIS_PASS: 'REDIS_PASSWORD' } } };

function release(over: Partial<Release> = {}): Release {
  return {
    id: 'r1',
    image: 'ghcr.io/acme/app:r1',
    digest: `sha256:${'1'.repeat(64)}`,
    apps: { web: { image: 'ghcr.io/acme/app:r1', digest: `sha256:${'1'.repeat(64)}`, env: { DATABASE_URL: 'postgres://db/app' }, processEnv: { worker: { DATABASE_URL: 'postgres://db/app', QUEUE: 'default' } } } },
    extraEnv: { cache: { REDIS_PASS: 'first' } },
    ...over,
  };
}

describe('releaseEnvDigest', () => {
  it('changes when one env value changes under the same keys', () => {
    // A rotated secret keeps the key set but changes the value; the digest must move.
    const a = releaseEnvDigest(settings, release());
    const b = releaseEnvDigest(settings, release({ extraEnv: { cache: { REDIS_PASS: 'second' } } }));
    expect(a).not.toBe(b);
  });

  it('stays the same when the env keys are reordered', () => {
    const forward = releaseEnvDigest(settings, release({ apps: { web: { image: 'ghcr.io/acme/app:r1', digest: `sha256:${'1'.repeat(64)}`, env: { A: '1', B: '2' } } } }));
    const reversed = releaseEnvDigest(settings, release({ apps: { web: { image: 'ghcr.io/acme/app:r1', digest: `sha256:${'1'.repeat(64)}`, env: { B: '2', A: '1' } } } }));
    expect(forward).toBe(reversed);
  });

  it('covers the primary env, the process env and the extra env', () => {
    const base = releaseEnvDigest(settings, release());
    const primary = releaseEnvDigest(settings, release({ env: { TOKEN: 'set' } }));
    const process = releaseEnvDigest(settings, release({ apps: { web: { image: 'ghcr.io/acme/app:r1', digest: `sha256:${'1'.repeat(64)}`, env: { DATABASE_URL: 'postgres://db/app' }, processEnv: { worker: { DATABASE_URL: 'postgres://db/app', QUEUE: 'urgent' } } } } }));
    expect(new Set([base, primary, process]).size).toBe(3);
  });

  it('returns a sha256 content address and never a value', () => {
    const digest = releaseEnvDigest(settings, release({ extraEnv: { cache: { REDIS_PASS: 'super-secret-value' } } }));
    expect(digest).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(digest).not.toContain('super-secret-value');
  });
});
