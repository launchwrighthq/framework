import { describe, expect, it } from 'vitest';
import type { EarlierStep, NodeStatus } from '../../../../src/index.mts';
import { VerifyStep } from '../../../../src/drivers/step/verify.mts';
import { FakeRegistry } from '../../../../src/testing/fake-registry.mts';
import { stepContext } from '../../../../src/testing/index.mts';

const API = `sha256:${'1'.repeat(64)}`;
const WEB = `sha256:${'2'.repeat(64)}`;
const OLD = `sha256:${'9'.repeat(64)}`;
const REPO = 'ghcr.io/acme';
const ENV = { GHCR_USER: 'deploy-bot', GHCR_TOKEN: 'ghcr-token-of-the-bot' };

const imagesStep: EarlierStep = {
  name: 'images',
  kind: 'images',
  state: 'changed',
  outputs: {
    registry: 'ghcr',
    images: {
      api: { ref: `${REPO}/acme-api:in-aaaaaaaaaaaa`, digest: API, action: 'build' },
      web: { ref: `${REPO}/acme-web:in-bbbbbbbbbbbb`, digest: WEB, action: 'reuse' },
    },
  },
};

const node = (name: string, digests: Record<string, string>): NodeStatus => ({ node: name, release: 'r1', digest: null, digests, healthy: true, containers: [] });

function world(opts: { nodes?: NodeStatus[]; health?: Record<string, number>; earlier?: EarlierStep[] } = {}) {
  const registry = new FakeRegistry();
  const health = opts.health ?? { 'https://acme.example/healthz': 200 };
  const statusCalls: string[] = [];
  const step = new VerifyStep(
    { health: Object.keys(health) },
    {
      status: async (target) => {
        statusCalls.push(target);
        return opts.nodes ?? [node('n1', { api: API, web: WEB }), node('n2', { api: API, web: WEB })];
      },
      releaseApps: async () => ({ project: 'acme', byTarget: { web: ['api', 'web'] } }),
      registry: registry.opener(),
      fetch: async (url) => new Response(null, { status: health[url] ?? 404 }),
    },
  );
  const ctx = stepContext({ env: ENV, targets: ['web'], earlier: opts.earlier ?? [imagesStep] });
  return { registry, step, ctx, statusCalls };
}

describe('VerifyStep', () => {
  it('moves the environment tag to each released digest', async () => {
    const w = world();
    const plan = await w.step.plan(w.ctx);
    expect(plan.state).toBe('planned');
    await w.step.apply(plan, w.ctx);
    expect(w.registry.images.get(`${REPO}/acme-api:production`)?.digest).toBe(API);
    expect(w.registry.images.get(`${REPO}/acme-web:production`)?.digest).toBe(WEB);
    expect(w.registry.calls.filter((c) => c.startsWith('copy '))).toEqual([`copy ${REPO}/acme-api@${API} ${REPO}/acme-api:production`, `copy ${REPO}/acme-web@${WEB} ${REPO}/acme-web:production`]);
  });

  it('reports a healthy target and each tag move in the apply, and nothing in the plan', async () => {
    const w = world();
    const plan = await w.step.plan(w.ctx);
    const planned = [...w.ctx.milestones];
    await w.step.apply(plan, w.ctx);
    const moves = [`tag ${REPO}/acme-api:production -> ${API}`, `tag ${REPO}/acme-web:production -> ${WEB}`];
    expect([w.step.title, planned, w.ctx.milestones]).toEqual(['Verifying the release', [], ['web: healthy', ...moves]]);
  });

  it('reports what failed on a target before the apply fails', async () => {
    const w = world({ nodes: [node('n1', { api: API, web: WEB }), node('n2', { api: OLD, web: WEB })] });
    await expect(w.step.apply(await w.step.plan(w.ctx), w.ctx)).rejects.toMatchObject({ code: 'deploy.verify.failed' });
    expect(w.ctx.milestones).toEqual([`web: node n2 runs api at ${OLD}, and the release is ${API}`]);
  });

  it('plans unchanged once every node runs the release and the tags moved', async () => {
    const w = world();
    await w.step.apply(await w.step.plan(w.ctx), w.ctx);
    expect((await w.step.plan(w.ctx)).state).toBe('unchanged');
  });

  it('fails and names the tag when the copy changes the digest', async () => {
    const w = world();
    w.registry.copyDigest = OLD;
    const err = w.step.apply(await w.step.plan(w.ctx), w.ctx);
    await expect(err).rejects.toMatchObject({ code: 'deploy.verify.tag', message: expect.stringContaining(`tag ${REPO}/acme-api:production names ${OLD}`) });
  });

  it('fails when a node runs another digest than the release', async () => {
    const w = world({ nodes: [node('n1', { api: API, web: WEB }), node('n2', { api: OLD, web: WEB })] });
    const err = w.step.apply(await w.step.plan(w.ctx), w.ctx);
    await expect(err).rejects.toMatchObject({ code: 'deploy.verify.failed', message: `target web node n2 runs api at ${OLD}, and the release is ${API}` });
    expect(w.registry.calls.filter((c) => c.startsWith('copy '))).toEqual([]);
  });

  it('fails when a health URL answers with another status than 200', async () => {
    const w = world({ health: { 'https://acme.example/healthz': 503 } });
    const err = w.step.apply(await w.step.plan(w.ctx), w.ctx);
    await expect(err).rejects.toMatchObject({ code: 'deploy.verify.failed', message: 'health https://acme.example/healthz gave 503' });
  });

  it('checks the digests that the release step gives in a run with no images step', async () => {
    const release: EarlierStep = { name: 'release', kind: 'release', state: 'changed', outputs: { digests: { web: { api: OLD } } } };
    const w = world({ earlier: [release], nodes: [node('n1', { api: OLD })] });
    const result = await w.step.apply(await w.step.plan(w.ctx), w.ctx);
    expect(result.state).toBe('changed');
    expect(w.ctx.lines).toContain('no images step in this run: tag production stays');
    expect(w.registry.sessions).toEqual([]);
  });

  it('checks the release id of each node in a rollback run', async () => {
    const w = world({ earlier: [], nodes: [{ ...node('n1', { api: OLD }), release: 'rel-0412' }] });
    const ctx = { ...w.ctx, rollback: { run: 'r-20261126-0900-a1b2', releases: { web: 'rel-0411' } } };
    await expect(w.step.apply(await w.step.plan(ctx), ctx)).rejects.toMatchObject({ code: 'deploy.verify.failed', message: 'target web node n1 runs release rel-0412, and the rollback release is rel-0411' });
  });

  it('names no required operator key', () => {
    expect(world().step.requires()).toEqual([]);
  });
});
