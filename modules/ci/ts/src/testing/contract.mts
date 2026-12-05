import { LaunchwrightError, moduleFixture } from '@launchwrighthq/kernel';
import { defineContract } from '@launchwrighthq/kernel/testing';
import { expect } from 'vitest';
import { REGISTRY_SPEC_VERSION, type RegistryDriver } from '../drivers/registry/contract.mts';

/** Every credential in a fixture holds this mark. No result and no error may hold it. */
export const SECRET_MARK = 'sekret';

const DIGEST = /^sha256:[a-f0-9]{64}$/;

/**
 * The registry contract. `repository` holds at least two manifests, and its first listed manifest
 * can be removed. `missing` is a repository that the registry does not know.
 */
export function registryContract(opts: { repository: string; missing: string }) {
  return defineContract<RegistryDriver>(
    'ci.registry',
    REGISTRY_SPEC_VERSION,
    [
      {
        name: 'list gives each manifest of a repository with its digest, tags and update time',
        async run(d) {
          const list = await d.list(opts.repository);
          expect(list.length).toBeGreaterThan(1);
          for (const m of list) {
            expect(m.digest).toMatch(DIGEST);
            expect(m.id.length).toBeGreaterThan(0);
            expect(Array.isArray(m.tags)).toBe(true);
            expect(typeof m.updatedAt).toBe('string');
          }
          expect(JSON.stringify(list)).not.toContain(SECRET_MARK);
        },
      },
      {
        name: 'remove deletes one manifest, and the next list no longer holds it',
        async run(d) {
          const [first, ...rest] = await d.list(opts.repository);
          await d.remove(opts.repository, first as NonNullable<typeof first>);
          const after = await d.list(opts.repository);
          expect(after.map((m) => m.digest)).toEqual(rest.map((m) => m.digest));
        },
      },
      {
        name: 'a repository that the registry does not know is ci.registry.not-found',
        async run(d) {
          const err = await d.list(opts.missing).then(
            () => undefined,
            (e: unknown) => e,
          );
          expect(err).toBeInstanceOf(LaunchwrightError);
          expect((err as LaunchwrightError).code).toBe('ci.registry.not-found');
          expect(JSON.stringify({ message: (err as LaunchwrightError).message, context: (err as LaunchwrightError).context })).not.toContain(SECRET_MARK);
        },
      },
      {
        name: 'live: liveDigests gives the sha256 digests that a deployment pins',
        async run(d) {
          if (!d.supports('live')) return;
          const live = await (d.liveDigests as NonNullable<RegistryDriver['liveDigests']>)();
          expect(live.size).toBeGreaterThan(0);
          for (const digest of live) expect(digest).toMatch(DIGEST);
        },
      },
    ],
    { casesFile: moduleFixture(import.meta.url, 'contract/registry.cases.json') },
  );
}
