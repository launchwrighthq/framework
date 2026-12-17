import { describe, expect, it } from 'vitest';
import type { NodeStatus, Plan } from '../../../src/drivers/target/contract.mts';
import type { ReleaseRecord } from '../../../src/services/releases.mts';
import { eventMilestone, renderPlan, renderStatus, statusVerdict } from '../../../src/services/render.mts';

const DIGEST = `sha256:${'a'.repeat(64)}`;
const ENV_A = `sha256:${'1'.repeat(64)}`;
const ENV_B = `sha256:${'2'.repeat(64)}`;
/** The short form the renderer prints: the digest without its prefix, first 12 characters. */
const shortA = ENV_A.replace('sha256:', '').slice(0, 12);

function node(over: Partial<NodeStatus> = {}): NodeStatus {
  return { node: 'app-1', release: 'r1', digest: DIGEST, healthy: true, containers: [{ service: 'web', state: 'running', health: 'healthy', digest: DIGEST }], envDigest: ENV_A, ...over };
}

function record(over: Partial<ReleaseRecord> = {}): ReleaseRecord {
  return { id: 'r1', image: 'ghcr.io/acme/app:r1', digest: DIGEST, version: null, commit: null, at: '2026-11-25T00:00:00.000Z', status: 'applied', rollback: false, envDigest: ENV_A, ...over };
}

describe('render env digest', () => {
  it('shows the env digest of each node in status, short form', () => {
    const lines = renderStatus('production', [node()], record());
    expect(lines.join('\n')).toContain(`env ${shortA}`);
  });

  it('reports env drift when a node stores another env digest than the last applied record', () => {
    const verdict = statusVerdict([node({ envDigest: ENV_B })], record({ envDigest: ENV_A }));
    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join(' ')).toMatch(/env drift/);
  });

  it('does not report env drift for a node that stores no env digest', () => {
    const verdict = statusVerdict([node({ envDigest: null })], record({ envDigest: ENV_A }));
    expect(verdict.problems.some((p) => p.includes('env drift'))).toBe(false);
  });

  it('shows the env digest change on a plan node that updates', () => {
    const plan: Plan = {
      target: 'production',
      driver: 'compose-ssh',
      release: { id: 'r1', image: 'ghcr.io/acme/app:r1', digest: DIGEST },
      nodes: [{ node: 'app-1', action: 'update', from: DIGEST, to: DIGEST, envFrom: ENV_A }],
      notes: [],
      envDigest: ENV_B,
    };
    expect(renderPlan(plan, []).join('\n')).toMatch(/env \S+ -> \S+/);
  });
});

describe('eventMilestone', () => {
  it('names the target and node of a passed rollout step', () => {
    expect(eventMilestone('production', { node: 'node-1', step: 'pull', ok: true, detail: 'pulled' })).toBe('production/node-1: pull ok');
  });

  it('gives the detail of a failed rollout step', () => {
    expect(eventMilestone('production', { node: 'node-1', step: 'health', ok: false, detail: 'GET /health 503' })).toBe('production/node-1: health failed: GET /health 503');
    expect(eventMilestone('production', { node: 'node-1', step: 'keys', ok: false })).toBe('production/node-1: keys failed');
  });

  it('names the target only for an event of the whole target', () => {
    expect(eventMilestone('web', { node: null, step: 'switch', ok: true, detail: 'spec pinned' })).toBe('web: switch ok');
  });
});
