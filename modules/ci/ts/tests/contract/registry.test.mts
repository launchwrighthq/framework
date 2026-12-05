import { runContract } from '@launchwrighthq/kernel/testing';
import { recordedFetch } from '@launchwrighthq/testing';
import { describe } from 'vitest';
import { DocrRegistry, GhcrRegistry } from '../../src/index.mts';
import { FakeRegistry, registryContract, SECRET_MARK } from '../../src/testing/index.mts';

const suite = registryContract({ repository: 'app', missing: 'nope' });
const digest = (c: string): string => `sha256:${c.repeat(64)}`;

describe('fake registry', () => {
  runContract(
    suite,
    () =>
      new FakeRegistry({
        repositories: {
          app: [
            { digest: digest('a'), tags: ['live'], updatedAt: '2026-11-12T10:00:00Z' },
            { digest: digest('b'), updatedAt: '2026-10-01T10:00:00Z' },
          ],
        },
        live: [digest('a')],
      }),
  );
});

describe('ghcr registry (recorded HTTP)', () => {
  runContract(suite, () => new GhcrRegistry({ token: `ghp_${SECRET_MARK}`, owner: 'acme' }, { fetch: recordedFetch('fixtures/http/ghcr/contract.json') }));
});

describe('docr registry (recorded HTTP)', () => {
  runContract(suite, () => new DocrRegistry({ token: `dop_v1_${SECRET_MARK}`, registry: 'acme' }, { fetch: recordedFetch('fixtures/http/docr/contract.json') }));
});
