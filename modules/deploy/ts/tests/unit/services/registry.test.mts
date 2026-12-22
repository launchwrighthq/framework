import { writeFileSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { dockerRegistry, parseInspect, type Registry, withRegistry } from '../../../src/services/registry.mts';
import { FakeProcesses } from '../../../src/testing/fake-process.mts';
import { FakeDocker, FakeRegistry, ghcrCredentials } from '../../../src/testing/fake-registry.mts';

const ENV = { GHCR_USER: 'deploy-bot', GHCR_TOKEN: 'ghcr-token-of-the-bot' };
const DIGEST = `sha256:${'3'.repeat(64)}`;

async function setup(credentials = ghcrCredentials(ENV.GHCR_USER, ENV.GHCR_TOKEN)) {
  const tmpRoot = await tmpDir();
  const registry = new FakeRegistry();
  const docker = new FakeDocker(registry, credentials);
  return { tmpRoot, registry, docker, open: dockerRegistry({ runner: docker.run, tmpRoot }) };
}

describe('dockerRegistry', () => {
  it('refuses a wrong login and removes its temporary folder', async () => {
    const s = await setup(ghcrCredentials(ENV.GHCR_USER, 'another-token'));
    await expect(s.open('ghcr', ENV)).rejects.toMatchObject({ code: 'deploy.registry.login', message: expect.stringContaining('ghcr.io') });
    expect(await readdir(s.tmpRoot)).toEqual([]);
  });

  it('names each missing login key before any docker call', async () => {
    const s = await setup();
    await expect(s.open('ghcr', { GHCR_USER: 'deploy-bot' })).rejects.toMatchObject({ code: 'deploy.registry.keys', message: 'the ghcr login needs GHCR_TOKEN' });
    expect(s.docker.calls).toEqual([]);
  });

  it('looks up a missing tag as null and a pushed tag with its platforms', async () => {
    const s = await setup();
    s.registry.seed('ghcr.io/acme/acme-api:in-aaaaaaaaaaaa', DIGEST, ['linux/amd64', 'linux/arm64']);
    const found = await withRegistry(s.open, 'ghcr', ENV, async ({ registry }) => [await registry.lookup('ghcr.io/acme/acme-api:in-bbbbbbbbbbbb'), await registry.lookup('ghcr.io/acme/acme-api:in-aaaaaaaaaaaa')]);
    expect(found).toEqual([null, { digest: DIGEST, platforms: ['linux/amd64', 'linux/arm64'] }]);
  });

  it('returns the digest that the copied tag names', async () => {
    const s = await setup();
    s.registry.seed('ghcr.io/acme/acme-api:in-aaaaaaaaaaaa', DIGEST);
    const digest = await withRegistry(s.open, 'ghcr', ENV, ({ registry }) => registry.copy(`ghcr.io/acme/acme-api@${DIGEST}`, 'ghcr.io/acme/acme-api:production'));
    expect(digest).toBe(DIGEST);
    expect(s.docker.calls.map((c) => c.args.slice(0, 3).join(' '))).toEqual(['login ghcr.io --username', 'buildx imagetools create', 'buildx imagetools inspect']);
    expect(s.docker.calls[1]?.args).toEqual(['buildx', 'imagetools', 'create', '--prefer-index=false', '--tag', 'ghcr.io/acme/acme-api:production', `ghcr.io/acme/acme-api@${DIGEST}`]);
  });
});

describe('dockerRegistry build contexts', () => {
  it('passes each named context as --build-context with its folder of the unpacked archive', async () => {
    const s = await setup();
    await withRegistry(s.open, 'ghcr', ENV, ({ registry }) =>
      registry.build({ ref: 'ghcr.io/acme/acme-web:in-aaaaaaaaaaaa', archive: 'source.tar', dockerfile: 'apps/web/Dockerfile', context: 'apps/web', contexts: { codes: 'packages/codes' }, platforms: ['linux/amd64'], buildArgs: {} }, () => undefined),
    );
    const build = s.docker.calls.find((c) => c.args[0] === 'buildx' && c.args[1] === 'build');
    const at = build?.args.indexOf('--build-context') ?? -1;
    expect(at).toBeGreaterThan(-1);
    expect(build?.args[at + 1]).toMatch(/^codes=.*\/context\/.*\/packages\/codes$/);
    expect(build?.args.at(-1)).toMatch(/\/apps\/web$/);
  });
});

describe('parseInspect', () => {
  it('reads the platform of a single manifest from the image config', () => {
    const text = JSON.stringify({ manifest: { digest: DIGEST }, image: { os: 'linux', architecture: 'arm64', variant: 'v8' } });
    expect(parseInspect(text, 'ghcr.io/acme/x:t')).toEqual({ digest: DIGEST, platforms: ['linux/arm64/v8'] });
  });

  it('leaves out the attestation entries of an index', () => {
    const text = JSON.stringify({ manifest: { digest: DIGEST, manifests: [{ platform: { os: 'linux', architecture: 'amd64' } }, { platform: { os: 'unknown', architecture: 'unknown' } }] }, image: {} });
    expect(parseInspect(text, 'ghcr.io/acme/x:t').platforms).toEqual(['linux/amd64']);
  });
});

describe('dockerRegistry load', () => {
  const REQ = { ref: 'ghcr.io/acme/acme-web:in-aaaaaaaaaaaa', archive: 'source.tar', dockerfile: 'apps/web/Dockerfile', platforms: ['linux/amd64'], buildArgs: { LW_COMMIT: 'c1' } };

  /** A docker CLI that accepts any login and build; a push build writes the digest into its metadata file. */
  function docker(): FakeProcesses {
    return new FakeProcesses().on((call) => {
      if (call.command === 'tar' || call.args[0] === 'login') return {};
      if (call.args[1] !== 'build') return undefined;
      const at = call.args.indexOf('--metadata-file');
      if (at > -1) writeFileSync(call.args[at + 1] as string, JSON.stringify({ 'containerimage.digest': DIGEST }));
      return {};
    });
  }

  it('builds into the local image store with --load and pushes nothing', async () => {
    const d = docker();
    await withRegistry(dockerRegistry({ runner: d.run, tmpRoot: await tmpDir() }), 'ghcr', ENV, async ({ registry }) => {
      await registry.load?.(REQ, () => undefined);
    });
    const build = d.calls.find((c) => c.args[1] === 'build');
    expect([build?.args.slice(0, 3), build?.args.includes('--push'), build?.args.includes('--metadata-file')]).toEqual([['buildx', 'build', '--load'], false, false]);
  });

  it('unpacks the source of one ref once for its load and its push', async () => {
    const d = docker();
    const digest = await withRegistry(dockerRegistry({ runner: d.run, tmpRoot: await tmpDir() }), 'ghcr', ENV, async ({ registry }) => {
      await registry.load?.(REQ, () => undefined);
      return registry.build(REQ, () => undefined);
    });
    expect(digest).toBe(DIGEST);
    expect(d.calls.map((c) => (c.command === 'tar' ? 'tar' : c.args.slice(0, 3).join(' ')))).toEqual(['login ghcr.io --username', 'tar', 'buildx build --load', 'buildx build --push']);
  });

  /** The build arguments of a session call, by flag. */
  async function buildFlags(use: (registry: Registry) => Promise<unknown>) {
    const d = docker();
    const result = await withRegistry(dockerRegistry({ runner: d.run, tmpRoot: await tmpDir() }), 'ghcr', ENV, ({ registry }) => use(registry));
    const args = d.calls.find((c) => c.args[1] === 'build')?.args ?? [];
    const of = (flag: string) => args.filter((_, i) => args[i - 1] === flag);
    return { result, tags: of('--tag'), to: of('--cache-to'), from: of('--cache-from') };
  }

  it('pushes the cache tag of the image with an inline cache and imports the same tag', async () => {
    expect(await buildFlags((registry) => registry.build(REQ, () => undefined))).toEqual({
      result: DIGEST,
      tags: [REQ.ref, 'ghcr.io/acme/acme-web:buildcache'],
      to: ['type=inline'],
      from: ['type=registry,ref=ghcr.io/acme/acme-web:buildcache'],
    });
  });

  it('imports the cache tag in a load build and exports no cache', async () => {
    expect(await buildFlags(async (registry) => registry.load?.(REQ, () => undefined))).toEqual({
      result: undefined,
      tags: [REQ.ref],
      to: [],
      from: ['type=registry,ref=ghcr.io/acme/acme-web:buildcache'],
    });
  });
});
