import { describe, expect, it } from 'vitest';
import { ComposeSshTarget } from '../../../src/drivers/target/compose-ssh.mts';
import type { Release } from '../../../src/drivers/target/contract.mts';
import { composeSettings } from '../../../src/services/compose.mts';
import { phaseDigestGate } from '../../../src/services/compose-phase.mts';
import { CONTRACT_RELEASES } from '../../../src/testing/index.mts';
import { phaseClient, phaseHost } from '../../support/phase-host.mts';
import { composeConfig, noSleep } from '../../support/worlds.mts';

const [r1, r2] = CONTRACT_RELEASES;
const STALWART = { image: 'stalwartlabs/stalwart:v0.11.8' };
const HOSTS = ['h1', 'h2', 'h3'];
/** The container port of the api service in the settings. No test listens on it. */
const API_PORT = 3000;
const ups = (cmds: string[]): string[] => cmds.filter((c) => c.includes(' up -d '));

/** A three-node compose target with the app service web and the extra service stalwart, on PhaseHosts. */
function phaseWorld() {
  const ssh = phaseClient(HOSTS);
  return { target: new ComposeSshTarget(composeConfig({ extras: { stalwart: STALWART } }), { ssh, sleep: noSleep }), ssh };
}

const phase = (release: Release, services: string[]): Release => ({ ...release, services });

describe('a release phase on compose-ssh', () => {
  it('pulls and starts only the named service on each node, and keeps current and Caddy', async () => {
    const { target, ssh } = phaseWorld();
    const result = await target.apply(await target.plan(phase(r1, ['stalwart'])));
    expect(result.status).toBe('applied');
    for (const host of HOSTS) {
      const h = phaseHost(ssh, host);
      expect(h.started).toEqual([['stalwart']]);
      expect(ups(h.commands)).toEqual([`cd '/srv/app' && docker compose -p 'app' -f '/srv/app/releases/${r1.id}/compose.yaml' up -d --no-deps 'stalwart'`]);
      expect(h.commands).toContain(`docker compose -p 'app' -f '/srv/app/releases/${r1.id}/compose.yaml' pull --quiet 'stalwart'`);
      expect([h.running, h.files.has('/srv/app/current'), h.files.has('/srv/app/caddy/Caddyfile')]).toEqual([null, false, false]);
    }
  });

  it('starts the rest with the next release that names no services', async () => {
    const { target, ssh } = phaseWorld();
    await target.apply(await target.plan(phase(r1, ['stalwart'])));
    const result = await target.apply(await target.plan(r1));
    expect(result.status).toBe('applied');
    for (const host of HOSTS) {
      const h = phaseHost(ssh, host);
      expect(h.running).toMatchObject({ release: r1.id, digest: r1.digest, services: ['web'] });
      expect(h.files.get('/srv/app/current')).toBe(r1.id);
      expect(ups(h.commands).at(-1)).toContain(' up -d --remove-orphans');
    }
  });

  it('starts the phase services again from current when the phase fails its health gate', async () => {
    const { target, ssh } = phaseWorld();
    await target.apply(await target.plan(r1));
    phaseHost(ssh, 'h1').sick.add('stalwart');
    const result = await target.apply(await target.plan(phase(r2, ['stalwart'])));
    expect(result).toMatchObject({ status: 'stopped', code: 'deploy.rollout.unhealthy' });
    expect(result.nodes[0]).toEqual({ node: 'app-1', outcome: 'reverted', detail: `back on ${r1.id}` });
    expect(ups(phaseHost(ssh, 'h1').commands).at(-1)).toBe(`cd '/srv/app' && docker compose -p 'app' -f '/srv/app/releases/${r1.id}/compose.yaml' up -d --no-deps 'stalwart'`);
    expect(phaseHost(ssh, 'h2').started).toEqual([]);
  });

  it('refuses a name that is not a service of the target before any node changes', async () => {
    const { target, ssh } = phaseWorld();
    const plan = await target.plan(phase(r1, ['mail']));
    await expect(target.apply(plan)).rejects.toMatchObject({ code: 'deploy.step.release.services', message: 'target production has no service mail (services: web, stalwart)' });
    for (const host of HOSTS) expect(ups(phaseHost(ssh, host).commands)).toEqual([]);
  });
});

describe('phaseDigestGate', () => {
  const s = composeSettings.parse({
    primaryApp: 'api',
    services: { api: { app: 'api', port: API_PORT }, worker: { app: 'jobs' } },
    extras: { stalwart: STALWART },
  });
  const apps = { api: { image: 'ghcr.io/acme/acme-api:r1', digest: r1.digest }, jobs: { image: 'ghcr.io/acme/acme-jobs:r1', digest: r2.digest } };
  const release: Release = { ...r1, image: apps.api.image, apps };

  it('checks only the image of the app whose service the phase starts', () => {
    expect(phaseDigestGate(s, phase(release, ['worker']))).toEqual({ primary: false, release: { ...release, services: ['worker'], apps: { jobs: apps.jobs } } });
  });

  it('checks no image for a phase of extra services and every image without a phase', () => {
    expect(phaseDigestGate(s, phase(release, ['stalwart']))).toEqual({ primary: false, release: { ...release, services: ['stalwart'], apps: {} } });
    expect(phaseDigestGate(s, release)).toEqual({ primary: true, release });
  });
});
