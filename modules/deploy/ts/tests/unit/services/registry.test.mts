import { readdir } from 'node:fs/promises';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { dockerRegistry, parseInspect, withRegistry } from '../../../src/services/registry.mts';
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
