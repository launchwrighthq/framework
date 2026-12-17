import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type App, createApp } from '@launchwrighthq/kernel';
import { tmpDir } from '@launchwrighthq/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { deployPrepareService, PrepareStep } from '../../../../src/drivers/step/prepare.mts';
import { ComposeSshTarget, DEPLOY, DEPLOY_TARGETS, deployProvider, DOCKER_COMPOSE_VERSION, DOCKER_ENGINE_VERSION } from '../../../../src/index.mts';
import { FakeSshClient } from '../../../../src/testing/fake-ssh.mts';
import { stepContext } from '../../../../src/testing/step-contract.mts';
import { noSleep } from '../../../support/worlds.mts';

const READ_TOKEN = 'ghp_read_token_0001';
/** The port of the one service of each compose target; no test listens on it. */
const WEB_PORT = 3000;
const SERVICE = `[targets.NAME.services.web]\nport = ${WEB_PORT}\nhealth = "/health"\n`;
const TARGETS = [
  'project = "acme"',
  '[targets.control]\ndriver = "compose-ssh"\nhosts = ["h1"]',
  SERVICE.replace('NAME', 'control'),
  '[targets.web]\ndriver = "compose-ssh"\nhosts = ["h2", "h3"]',
  SERVICE.replace('NAME', 'web'),
  '[targets.edge]\ndriver = "fake"',
  '[servers.h1]\nhost = "h1"\n[servers.h2]\nhost = "h2"\n[servers.h3]\nhost = "h3"',
].join('\n');

const apps: App[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.shutdown();
});

/** Targets control (h1) and web (h2, h3) over fake SSH, and edge on the fake driver, which prepares nothing. */
async function world(settings: Record<string, unknown> = {}) {
  const root = await tmpDir();
  await mkdir(join(root, 'deploy'));
  await writeFile(join(root, 'deploy', 'targets.toml'), TARGETS);
  const app = createApp({ providers: [deployProvider], config: { deploy: { root } } });
  await app.boot();
  apps.push(app);
  const ssh = new FakeSshClient(['h1', 'h2', 'h3']);
  app.get(DEPLOY_TARGETS).extend('compose-ssh', (cfg) => new ComposeSshTarget({ ...cfg, privateKey: 'ssh-key' }, { ssh, sleep: noSleep }));
  const step = new PrepareStep(settings, { targets: deployPrepareService(app.get(DEPLOY)) });
  const ctx = stepContext({ root, targets: ['web', 'edge', 'control'], env: { DEPLOY_SSH_KEY: 'ssh-key', DEPLOY_HOST_KEYS: '{}', GHCR_USER: 'acme-bot', GHCR_READ_TOKEN: READ_TOKEN } });
  return { ssh, step, ctx };
}

describe('PrepareStep', () => {
  it('names the SSH keys and the registry read keys', () => {
    expect(new PrepareStep({}, { targets: { nodesOf: async () => null } }).requires()).toEqual(['DEPLOY_SSH_KEY', 'DEPLOY_HOST_KEYS', 'GHCR_USER', 'GHCR_READ_TOKEN']);
    expect(new PrepareStep({ login: false }, { targets: { nodesOf: async () => null } }).requires()).toEqual(['DEPLOY_SSH_KEY', 'DEPLOY_HOST_KEYS']);
  });

  it('plans each node of each target with the prepare capability, in the environment order', async () => {
    const w = await world();
    const plan = await w.step.plan(w.ctx);
    expect(plan.summary).toBe('prepare web/h2, web/h3, control/h1');
    expect(w.ctx.lines).toEqual([
      'web/h2: install Docker, log in to ghcr.io',
      'web/h3: install Docker, log in to ghcr.io',
      'edge: the driver prepares no node',
      'control/h1: install Docker, log in to ghcr.io',
    ]);
    expect([...w.ssh.hosts.values()].map((h) => ({ docker: h.docker, logins: h.logins }))).toEqual([0, 1, 2].map(() => ({ docker: null, logins: [] })));
  });

  it('with install false, leaves Docker to the node and only logs it in', async () => {
    const w = await world({ install: false });
    const plan = await w.step.plan(w.ctx);
    expect(w.ctx.lines[0]).toBe('web/h2: Docker left to the node, log in to ghcr.io');
    await w.step.apply(plan, w.ctx);
    for (const h of w.ssh.hosts.values()) {
      expect({ docker: h.docker, logins: h.logins }).toEqual({ docker: null, logins: ['ghcr.io acme-bot'] });
      expect(h.commands.some((c) => c.startsWith('sudo -n bash '))).toBe(false);
    }
    expect((await w.step.plan(w.ctx)).state).toBe('unchanged');
  });

  it('installs Docker and logs each node in with the read token on stdin', async () => {
    const w = await world();
    await w.step.apply(await w.step.plan(w.ctx), w.ctx);
    for (const h of w.ssh.hosts.values()) {
      expect({ docker: h.docker, logins: h.logins }).toEqual({ docker: { engine: DOCKER_ENGINE_VERSION, compose: DOCKER_COMPOSE_VERSION }, logins: ['ghcr.io acme-bot'] });
      expect(h.stdins).toContain(READ_TOKEN);
      expect(h.commands.join('\n')).not.toContain(READ_TOKEN);
    }
    expect((await w.step.plan(w.ctx)).state).toBe('unchanged');
  });

  it('logs the nodes in again after the read token changes', async () => {
    const w = await world();
    await w.step.apply(await w.step.plan(w.ctx), w.ctx);
    const rotated = { ...w.ctx, env: { ...w.ctx.env, GHCR_READ_TOKEN: 'ghp_read_token_0002' } };
    expect((await w.step.plan(rotated)).summary).toBe('prepare web/h2, web/h3, control/h1');
  });

  it('reports each prepared node as ready, in the environment order', async () => {
    const w = await world();
    await w.step.apply(await w.step.plan(w.ctx), w.ctx);
    expect([w.step.title, w.ctx.milestones]).toEqual(['Preparing nodes', ['web/h2: ready', 'web/h3: ready', 'control/h1: ready']]);
  });

  it('fails with deploy.node.login when the registry refuses the token', async () => {
    const w = await world();
    w.ssh.host('h2').registryPassword = 'another-token';
    await expect(w.step.apply(await w.step.plan(w.ctx), w.ctx)).rejects.toMatchObject({ code: 'deploy.node.login' });
  });
});
