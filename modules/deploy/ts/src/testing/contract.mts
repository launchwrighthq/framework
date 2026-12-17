import { LaunchwrightError, moduleFixture } from '@launchwrighthq/kernel';
import { defineContract } from '@launchwrighthq/kernel/testing';
import { expect } from 'vitest';
import { SERVER_SPEC_VERSION, type ServerProvider, type ServerSpec } from '../drivers/server/contract.mts';
import { type DeployTarget, type OnceRequest, type OnceResult, type Release, TARGET_SPEC_VERSION } from '../drivers/target/contract.mts';
import { sameDigest } from '../services/digest.mts';

/** The cases file of a kind: `fixtures/contract/<kind>.cases.json` of the module. */
const casesFile = (kind: string): URL => moduleFixture(import.meta.url, `contract/${kind}.cases.json`);

/** Every credential in a fixture holds this mark. No result and no error may hold it. */
export const SECRET_MARK = 'sekret';

function expectNoSecret(value: unknown): void {
  const text = value instanceof Error ? JSON.stringify({ message: value.message, context: (value as LaunchwrightError).context }) : JSON.stringify(value);
  expect(text).not.toContain(SECRET_MARK);
}

async function rejection(p: Promise<unknown>): Promise<LaunchwrightError> {
  const err = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(LaunchwrightError);
  return err as LaunchwrightError;
}

const digest = (c: string): string => `sha256:${c.repeat(64)}`;

/** Three builds of one image. The contract deploys them in order. */
export const CONTRACT_RELEASES: [Release, Release, Release] = [
  { id: 'r1', image: 'ghcr.io/acme/app:r1', digest: digest('1'), env: { DATABASE_URL: `postgres://app:${SECRET_MARK}@db/app` } },
  { id: 'r2', image: 'ghcr.io/acme/app:r2', digest: digest('2'), env: { DATABASE_URL: `postgres://app:${SECRET_MARK}@db/app` } },
  { id: 'r3', image: 'ghcr.io/acme/app:r3', digest: digest('3'), env: { DATABASE_URL: `postgres://app:${SECRET_MARK}@db/app` } },
];

/**
 * What a contract case asks the target's world to do.
 * - `healthy`: every node pulls the pinned digest and passes the health gate;
 * - `mismatch`: every node pulls another digest than the build;
 * - `unhealthy`: the second node fails the health gate on any release it switches to next;
 * - `once-exit`: every one-off run exits 3.
 */
export type TargetScenario = 'healthy' | 'mismatch' | 'unhealthy' | 'once-exit';

/** A target with the `once` capability: it runs a command in a one-off container of a service of a release. */
type OnceTarget = DeployTarget & { runOnce(node: string, release: Release, request: OnceRequest): Promise<OnceResult> };

/**
 * The deploy target contract. `arrange` sets the scenario of the driver's world: a fake host, a
 * stubbed API or the fake target's own fields.
 */
export function targetContract(opts: { arrange(d: DeployTarget, s: TargetScenario): void | Promise<void> }) {
  const [r1, r2, r3] = CONTRACT_RELEASES;
  const digests = async (d: DeployTarget): Promise<Array<string | null>> => (await d.status()).filter((n) => n.containers.length > 0 || n.digest !== null).map((n) => n.digest);
  return defineContract<DeployTarget>('deploy.target', TARGET_SPEC_VERSION, [
    {
      name: 'plan of a new release names every node to update and changes nothing',
      async run(d) {
        await opts.arrange(d, 'healthy');
        const before = await d.status();
        const plan = await d.plan(r1);
        expect(plan.nodes.length).toBeGreaterThan(0);
        expect(plan.nodes.every((n) => n.action === 'update' && sameDigest(n.to, r1.digest))).toBe(true);
        expect(plan.release.id).toBe('r1');
        expect(await d.status()).toEqual(before);
        expectNoSecret({ nodes: plan.nodes, notes: plan.notes });
      },
    },
    {
      name: 'apply moves every node to the release, and status reads the release digest from the running containers',
      async run(d) {
        await opts.arrange(d, 'healthy');
        const result = await d.apply(await d.plan(r1));
        expect(result).toMatchObject({ status: 'applied', release: 'r1' });
        expect(result.nodes.every((n) => n.outcome === 'updated')).toBe(true);
        const status = await d.status();
        expect(status.length).toBeGreaterThan(0);
        expect(status.every((n) => n.healthy)).toBe(true);
        expect(new Set(await digests(d))).toEqual(new Set([r1.digest]));
        expectNoSecret(result);
      },
    },
    {
      name: 'a plan of the running release keeps every node, and its apply changes none',
      async run(d) {
        await opts.arrange(d, 'healthy');
        await d.apply(await d.plan(r1));
        const plan = await d.plan(r1);
        expect(plan.nodes.every((n) => n.action === 'keep')).toBe(true);
        const result = await d.apply(plan);
        expect(result.status).toBe('applied');
        expect(result.nodes.every((n) => n.outcome === 'unchanged')).toBe(true);
      },
    },
    {
      name: 'rollback puts every node back on an earlier release',
      async run(d) {
        await opts.arrange(d, 'healthy');
        await d.apply(await d.plan(r1));
        await d.apply(await d.plan(r2));
        expect(new Set(await digests(d))).toEqual(new Set([r2.digest]));
        const back = await d.rollback(r1);
        expect(back.status).toBe('applied');
        expect(new Set(await digests(d))).toEqual(new Set([r1.digest]));
      },
    },
    {
      name: 'a release without a sha256 digest is refused before anything runs',
      async run(d) {
        await opts.arrange(d, 'healthy');
        const err = await rejection(d.plan({ id: 'bad', image: 'ghcr.io/acme/app:bad', digest: 'latest' }));
        expect(err.code).toBe('deploy.release.invalid');
      },
    },
    {
      name: 'digest: a pulled digest that differs from the build stops the rollout before the first node changes',
      async run(d) {
        if (!d.supports('digest')) return;
        await opts.arrange(d, 'healthy');
        await d.apply(await d.plan(r1));
        await opts.arrange(d, 'mismatch');
        const result = await d.apply(await d.plan(r2));
        expect(result).toMatchObject({ status: 'stopped', code: 'deploy.rollout.digest' });
        expect(result.nodes.some((n) => n.outcome === 'updated' || n.outcome === 'reverted')).toBe(false);
        expect(new Set(await digests(d))).toEqual(new Set([r1.digest]));
      },
    },
    {
      name: 'rolling: the rollout stops at the first unhealthy node, puts it back, and leaves the rest on the old release',
      async run(d) {
        if (!d.supports('rolling')) return;
        await opts.arrange(d, 'healthy');
        await d.apply(await d.plan(r1));
        await opts.arrange(d, 'unhealthy');
        const result = await d.apply(await d.plan(r3));
        expect(result).toMatchObject({ status: 'stopped', code: 'deploy.rollout.unhealthy' });
        const outcomes = result.nodes.map((n) => n.outcome);
        expect(outcomes[0]).toBe('updated');
        expect(outcomes[1]).toBe('reverted');
        expect(outcomes.slice(2).every((o) => o === 'skipped')).toBe(true);
        const after = await digests(d);
        expect(after[0]).toBe(r3.digest);
        expect(after.slice(1).every((x) => sameDigest(x, r1.digest))).toBe(true);
      },
    },
    {
      name: 'env: a changed release env plans a change, apply writes it, and the stored env digest moves',
      async run(d) {
        if (!d.supports('env')) return;
        // A node with no app service, such as a managed database, carries no env digest.
        const envOf = (s: Array<{ envDigest?: string | null }>): Array<string | null | undefined> => s.filter((n) => n.envDigest != null).map((n) => n.envDigest);
        await opts.arrange(d, 'healthy');
        await d.apply(await d.plan(r1));
        const before = envOf(await d.status());
        expect(before.length).toBeGreaterThan(0);
        // A rotated secret: the same id and image, one changed env value.
        const rotated: Release = { ...r1, env: { DATABASE_URL: `postgres://app:${SECRET_MARK}-rotated@db/app` } };
        const plan = await d.plan(rotated);
        expect(plan.nodes.every((n) => n.action === 'update')).toBe(true);
        expectNoSecret({ nodes: plan.nodes, notes: plan.notes, envDigest: plan.envDigest });
        const result = await d.apply(plan);
        expect(result.status).toBe('applied');
        expectNoSecret(result);
        const after = await d.status();
        expect(envOf(after)).not.toEqual(before);
        for (const digest of envOf(after)) {
          expect(digest).toMatch(/^sha256:[a-f0-9]{64}$/);
          expectNoSecret(digest);
        }
      },
    },
    {
      name: 'once: a one-off run of a service of the release gives the exit code of its command and its last lines, and changes no running node',
      async run(d) {
        if (!d.supports('once')) return;
        const target = d as OnceTarget;
        await opts.arrange(d, 'healthy');
        await d.apply(await d.plan(r1));
        const before = await d.status();
        const first = before.find((n) => n.containers.length > 0);
        expect(first).toBeDefined();
        const lines: string[] = [];
        const request: OnceRequest = { service: first!.containers[0]!.service, command: ['lw', 'db', 'migrate'], name: 'lw-migrate-r1', timeoutMs: 60_000, log: (line) => lines.push(line) };
        const ran = await target.runOnce(first!.node, r1, request);
        expect(ran).toEqual({ exit: 0, tail: lines.slice(-20) });
        expect(await d.status()).toEqual(before);
        await opts.arrange(d, 'once-exit');
        expect((await target.runOnce(first!.node, r1, request)).exit).toBe(3);
        expectNoSecret({ lines, ran });
      },
    },
  ], { casesFile: casesFile('target') });
}

/** What a server contract case asks the provider to answer. */
export type ServerScenario = 'create' | 'list' | 'status' | 'destroy' | 'cancel' | 'refused' | 'missing';

/** The spec of the contract's create and the labels of its list. */
export const CONTRACT_SPEC: ServerSpec = {
  name: 'app-burst-1',
  type: 'cx22',
  location: 'fsn1',
  image: 'ubuntu-24.04',
  labels: { 'lw-project': 'app', 'lw-pool': 'burst' },
};

/**
 * The server provider contract. `arrange` makes the provider answer the scenario: a recorded
 * fixture for a real driver, servers in memory for the fake. `spec` and `existing` are the create
 * spec and the id of a server the `status`, `destroy` and `cancel` scenarios know. `missing` is an
 * id the provider does not know.
 */
export function serverContract(opts: { arrange(d: ServerProvider, s: ServerScenario): void | Promise<void>; spec?: ServerSpec; existing: string; missing: string }) {
  const spec = opts.spec ?? CONTRACT_SPEC;
  return defineContract<ServerProvider>('deploy.server', SERVER_SPEC_VERSION, [
    {
      name: 'billing and capabilities agree: hourly has destroy, monthly has cancel',
      run(d) {
        expect(d.supports('destroy')).toBe(d.billing === 'hourly');
        expect(d.supports('cancel')).toBe(d.billing === 'monthly');
      },
    },
    {
      name: 'create returns the new server with its id, name, type and labels',
      async run(d) {
        await opts.arrange(d, 'create');
        const s = await d.create(spec);
        expect(s.id).toMatch(/\S/);
        expect(s.name).toBe(spec.name);
        expect(s.provider).toBe(d.name);
        expect(s.type).toBe(spec.type);
        expect(['starting', 'running']).toContain(s.state);
        expect(s.billing).toBe(d.billing);
        if (d.supports('labels')) expect(s.labels).toEqual(spec.labels);
        expectNoSecret(s);
      },
    },
    {
      name: 'list with labels returns only servers that carry every label',
      async run(d) {
        await opts.arrange(d, 'list');
        if (!d.supports('labels')) {
          expect(await d.list(spec.labels)).toEqual([]);
          return;
        }
        const servers = await d.list(spec.labels);
        expect(servers.length).toBeGreaterThan(0);
        for (const s of servers) {
          expect(s.provider).toBe(d.name);
          for (const [k, v] of Object.entries(spec.labels ?? {})) expect(s.labels[k]).toBe(v);
        }
      },
    },
    {
      name: 'status reads one server by id',
      async run(d) {
        await opts.arrange(d, 'status');
        const s = await d.status(opts.existing);
        expect(s.id).toBe(opts.existing);
        expect(s.provider).toBe(d.name);
      },
    },
    {
      name: 'destroy ends an hourly server; a monthly provider refuses destroy and names cancel',
      async run(d) {
        await opts.arrange(d, 'destroy');
        if (d.supports('destroy')) {
          await d.destroy(opts.existing);
          return;
        }
        const err = await rejection(d.destroy(opts.existing));
        expect(err.code).toBe('deploy.server.destroy-unsupported');
        expect(err.message).toContain('cancel');
      },
    },
    {
      name: 'cancel ends a monthly contract and returns its end date',
      async run(d) {
        if (!d.supports('cancel')) return;
        await opts.arrange(d, 'cancel');
        const r = await d.cancel!(opts.existing);
        expect(r.cancelDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      },
    },
    {
      name: 'a rejected credential rejects with deploy.server.auth, and the error holds no credential',
      async run(d) {
        await opts.arrange(d, 'refused');
        const err = await rejection(d.list());
        expect(err.code).toBe('deploy.server.auth');
        expectNoSecret(err);
      },
    },
    {
      name: 'status of an unknown id rejects with deploy.server.not-found',
      async run(d) {
        await opts.arrange(d, 'missing');
        const err = await rejection(d.status(opts.missing));
        expect(err.code).toBe('deploy.server.not-found');
      },
    },
  ], { casesFile: casesFile('server') });
}
