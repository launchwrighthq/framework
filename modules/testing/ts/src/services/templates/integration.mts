import type { TierTemplate } from './template.mts';
import { BEHAVIOUR_BLOCK } from './unit.mts';

/** The `integration` tier: the skeleton of `unit`, in `tests/integration/`. */
export const integrationTemplate: TierTemplate = {
  tier: 'integration',
  when: 'Real Postgres, Redis, RabbitMQ or MinIO from lw test services, loopback servers, and the binaries that module.toml [testing] binaries lists.',
  ts: { path: 'tests/integration/{{mirror}}{{suffix}}', header: '', imports: ["import { describe, expect, it } from 'vitest';"], head: '', block: BEHAVIOUR_BLOCK.ts, once: false },
  py: { path: 'tests/integration/{{mirrorDir}}test_{{stem}}.py', header: '"""Integration tests of {{module}}."""', imports: [], head: '', block: BEHAVIOUR_BLOCK.py, once: false },
};
