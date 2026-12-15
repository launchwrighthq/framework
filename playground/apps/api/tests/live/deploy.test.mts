// The playground deploys to `digitalocean` and to `compose-ssh`, and
// `lw deploy status` reads each target. It runs on request only:
//
//   LW_TEST_LIVE=digitalocean LW_TEST_LIVE_CONFIG=<config.json> ../node_modules/.bin/vitest run --project live
//
// `config.json` names the env file with DIGITALOCEAN_ACCESS_TOKEN: { "envFile", "evidenceDir"? }.
// The test reads that file and prints no value of it. It rents one droplet tagged
// `launchwright-live`, builds the playground API image here, pushes it to a registry on the droplet
// through an SSH tunnel, deploys it through the deploy module of the booted playground, and
// destroys the droplet and its SSH key in `finally`. The droplet also serves the `compose-ssh`
// target: the same host, named in the targets file.
/* eslint-disable lw-test/no-real-sleep, lw-test/no-fixed-port -- a live test waits for a real droplet, and the image name holds the registry port, so the tunnel and the droplet use the same fixed port */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { deployCommand, Ssh2Client, type SshSession } from '@launchwrighthq/deploy';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { live } from '@launchwrighthq/testing';
import { expect, it } from 'vitest';
import { bootPlayground, configWith, PLAYGROUND, REPO } from '../../../../tests/support/playground.mts';

const TAG = 'launchwright-live';
const API = 'https://api.digitalocean.com/v2';
/** 2 GB: the 512 MB and 1 GB sizes are too small for the playground API after boot. */
const SIZE = 's-1vcpu-2gb';
const REGION = 'fra1';
const IMAGE = 'docker-20-04';
/** The registry port on the droplet and of the tunnel here. */
const REGISTRY_PORT = 5005;

interface LiveConfig {
  envFile: string;
  evidenceDir?: string;
}

function liveConfig(): { keys: Map<string, string>; config: LiveConfig } {
  const path = process.env['LW_TEST_LIVE_CONFIG'];
  if (!path) throw new LaunchwrightError('testing.live.config', 'set LW_TEST_LIVE_CONFIG to a JSON file with envFile, the env file of the live keys');
  const config = JSON.parse(readFileSync(path, 'utf8')) as LiveConfig;
  const keys = new Map<string, string>();
  for (const line of readFileSync(config.envFile, 'utf8').split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(line);
    if (m) keys.set(m[1]!, m[2]!.trim().replace(/^(['"])(.*)\1$/, '$2'));
  }
  return { keys, config };
}

/** One DigitalOcean API call. An error names the method, the path and the status, never the token. */
async function api<T>(token: string, method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  if (!res.ok) throw new LaunchwrightError('testing.live.digitalocean', `${method} ${path} answered ${res.status}: ${text.slice(0, 300)}`, { context: { status: res.status } });
  return (text ? JSON.parse(text) : {}) as T;
}

function run(cmd: string, args: string[], cwd = REPO): string {
  try {
    return execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
  } catch (cause) {
    const stderr = String((cause as { stderr?: unknown }).stderr ?? '').trim().split('\n').slice(-8).join('\n');
    throw new LaunchwrightError('testing.live.command', `${cmd} ${args.slice(0, 3).join(' ')} failed: ${stderr}`, { cause });
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Builds the playground API image: a `pnpm deploy` of apps/api, the project files, and `node --import tsx`. */
function buildImage(dir: string, ref: string): void {
  const ctx = join(dir, 'ctx');
  const skip = new Set(['node_modules', '.lw', 'tests', '.claude', '.codex', '.agents', '.githooks', '.github', 'apps/api']);
  cpSync(PLAYGROUND, join(ctx, 'playground'), { recursive: true, filter: (src) => !skip.has(relative(PLAYGROUND, src)) });
  run('pnpm', ['--filter', '@playground/api', 'deploy', '--legacy', join(ctx, 'playground', 'apps', 'api')]);
  symlinkSync('apps/api/node_modules', join(ctx, 'playground', 'node_modules'));
  writeFileSync(
    join(ctx, 'Dockerfile'),
    ['FROM node:22-slim', 'WORKDIR /app/playground', 'COPY playground /app/playground', 'ENV PORT=3000 LW_ENV=local NODE_ENV=production', 'EXPOSE 3000', 'CMD ["node", "--import", "tsx", "apps/api/src/main.mts"]', ''].join('\n'),
  );
  run('docker', ['build', '-q', '-t', ref, ctx]);
}

interface Droplet {
  id: number;
  name: string;
  status: string;
  tags: string[];
  networks: { v4: Array<{ ip_address: string; type: string }> };
}

live('digitalocean')('L5 deploy', () => {
  it('deploys the playground to digitalocean and compose-ssh and reads lw deploy status', async () => {
    const { keys, config } = liveConfig();
    const token = keys.get('DIGITALOCEAN_ACCESS_TOKEN') ?? '';
    expect(token).not.toBe('');
    const runId = `${Date.now()}`;
    const name = `${TAG}-${runId}`;
    const dir = mkdtempSync(join(tmpdir(), 'lw-live-deploy-'));
    const evidence: Record<string, unknown> = { run: runId, size: SIZE, region: REGION, image: IMAGE };
    const ref = `127.0.0.1:${REGISTRY_PORT}/playground:live-${runId}`;
    let dropletId: number | undefined;
    let keyId: number | undefined;
    let tunnel: ReturnType<typeof spawn> | undefined;
    let createdAt = 0;
    try {
      const before = await api<{ droplets: Droplet[] }>(token, 'GET', '/droplets?per_page=200');
      evidence.dropletsBefore = before.droplets.map((d) => ({ id: d.id, name: d.name, tags: d.tags }));
      expect(before.droplets.filter((d) => d.tags.includes(TAG))).toEqual([]);

      run('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', TAG, '-f', join(dir, 'id')]);
      run('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', `${TAG}-host`, '-f', join(dir, 'host')]);
      const hostPub = readFileSync(join(dir, 'host.pub'), 'utf8').trim();
      const hostFp = run('ssh-keygen', ['-lf', join(dir, 'host.pub')]).split(' ')[1]!;
      const privateKey = readFileSync(join(dir, 'id'), 'utf8');

      const started = Date.now();
      buildImage(dir, ref);
      evidence.buildSeconds = Math.round((Date.now() - started) / 1000);

      keyId = (await api<{ ssh_key: { id: number } }>(token, 'POST', '/account/keys', { name, public_key: readFileSync(join(dir, 'id.pub'), 'utf8').trim() })).ssh_key.id;
      const hostKey = readFileSync(join(dir, 'host'), 'utf8').trim().split('\n').map((l) => `      ${l}`).join('\n');
      const userData = [
        '#cloud-config',
        'ssh_deletekeys: true',
        'ssh_genkeytypes: []',
        'ssh_keys:',
        '  ed25519_private: |',
        hostKey,
        `  ed25519_public: ${hostPub}`,
        'runcmd:',
        `  - docker run -d --restart=always --name lw-live-registry -p 127.0.0.1:${REGISTRY_PORT}:5000 registry:2`,
        '',
      ].join('\n');
      const created = await api<{ droplet: Droplet }>(token, 'POST', '/droplets', { name, region: REGION, size: SIZE, image: IMAGE, ssh_keys: [keyId], tags: [TAG], user_data: userData });
      dropletId = created.droplet.id;
      createdAt = Date.now();
      evidence.droplet = { id: dropletId, name, createdAt: new Date(createdAt).toISOString() };

      let ip = '';
      for (let i = 0; i < 90 && !ip; i++) {
        await sleep(5000);
        const d = (await api<{ droplet: Droplet }>(token, 'GET', `/droplets/${dropletId}`)).droplet;
        if (d.status === 'active') ip = d.networks.v4.find((n) => n.type === 'public')?.ip_address ?? '';
      }
      expect(ip).not.toBe('');
      const hostKeys = { [ip]: hostFp, [name]: hostFp, 'live-1': hostFp };
      const ssh = new Ssh2Client({ user: 'root', privateKey, hostKeys, acceptUnknownHostKeys: false, readyTimeoutMs: 20_000, connectAttempts: 6, connectRetryMs: 10_000 });
      let session: SshSession | undefined;
      for (let i = 0; i < 60 && !session; i++) {
        try {
          session = await ssh.connect({ name, host: ip, port: 22, user: 'root' });
        } catch (e) {
          if (!(e instanceof LaunchwrightError)) throw e;
          await sleep(5000);
        }
      }
      expect(session).toBeDefined();
      const ready = await session!.exec(`cloud-init status --wait >/dev/null; for i in $(seq 1 60); do curl -fsS 127.0.0.1:${REGISTRY_PORT}/v2/ >/dev/null && break; sleep 2; done; docker compose version --short; curl -fsS -o /dev/null -w '%{http_code}' 127.0.0.1:${REGISTRY_PORT}/v2/`);
      await session!.close();
      evidence.nodeReady = ready.stdout.trim().split('\n');
      expect(ready.stdout.trim().endsWith('200')).toBe(true);

      writeFileSync(join(dir, 'known_hosts'), `${ip} ${hostPub}\n`);
      tunnel = spawn('ssh', ['-i', join(dir, 'id'), '-o', 'IdentitiesOnly=yes', '-o', `UserKnownHostsFile=${join(dir, 'known_hosts')}`, '-o', 'StrictHostKeyChecking=yes', '-o', 'BatchMode=yes', '-o', 'ExitOnForwardFailure=yes', '-N', '-L', `${REGISTRY_PORT}:127.0.0.1:${REGISTRY_PORT}`, `root@${ip}`], { stdio: 'ignore' });
      let open = false;
      for (let i = 0; i < 30 && !open; i++) {
        await sleep(1000);
        open = await fetch(`http://127.0.0.1:${REGISTRY_PORT}/v2/`).then((r) => r.ok, () => false);
      }
      expect(open).toBe(true);
      const pushStarted = Date.now();
      const pushed = run('docker', ['push', ref]);
      evidence.pushSeconds = Math.round((Date.now() - pushStarted) / 1000);
      const digest = /digest: (sha256:[a-f0-9]{64})/.exec(pushed)?.[1] ?? '';
      expect(digest).not.toBe('');
      evidence.digest = digest;

      const project = join(dir, 'project');
      mkdirSync(join(project, 'deploy'), { recursive: true });
      const service = ['port = 3000', 'health = "/health"'].join('\n');
      writeFileSync(
        join(project, 'deploy', 'targets.toml'),
        [
          'project = "playground"',
          '',
          '[targets.digitalocean]',
          'driver = "digitalocean"',
          `tag = "${TAG}"`,
          'health = { attempts = 90, intervalMs = 2000 }',
          '[targets.digitalocean.services.web]',
          service,
          '',
          '[targets.compose-ssh]',
          'driver = "compose-ssh"',
          'hosts = ["live-1"]',
          'dir = "/srv/playground-ssh"',
          'health = { attempts = 90, intervalMs = 2000 }',
          '[targets.compose-ssh.services.web]',
          service,
          '',
          '[servers.live-1]',
          'provider = "digitalocean"',
          `id = "${dropletId}"`,
          `host = "${ip}"`,
          'user = "root"',
          '',
        ].join('\n'),
      );
      const ssh2 = { privateKey, user: 'root', hostKeys };
      const playground = await bootPlayground({
        config: configWith((c) => {
          c.modules['deploy'] = { root: project, target: { default: 'digitalocean', drivers: { digitalocean: { token, ...ssh2 }, 'compose-ssh': ssh2 } } };
        }),
      });
      const lw = async (args: string[]) => {
        const lines: string[] = [];
        const code = await deployCommand.run(args, { app: playground.app, out: (l) => lines.push(l), err: (l) => lines.push(l) });
        return { args: ['lw', 'deploy', ...args].join(' '), code, lines };
      };
      const commands: Array<{ args: string; code: number; lines: string[] }> = [];
      try {
        commands.push(await lw(['apply', 'digitalocean', '--image', ref, '--digest', digest, '--id', `live-${runId}-do`]));
        commands.push(await lw(['status', 'digitalocean']));
        // Both targets use the Compose project `playground` on one host. Stop the containers of the
        // first rollout, so the compose-ssh plan updates the node instead of keeping it.
        const node = await ssh.connect({ name, host: ip, port: 22, user: 'root' });
        const down = await node.exec('docker compose -p playground down');
        await node.close();
        commands.push({ args: 'ssh root@node docker compose -p playground down', code: down.code, lines: down.stderr.trim().split('\n') });
        commands.push(await lw(['apply', 'compose-ssh', '--image', ref, '--digest', digest, '--id', `live-${runId}-ssh`]));
        commands.push(await lw(['status', 'compose-ssh']));
      } finally {
        await playground.app.shutdown();
      }
      evidence.commands = commands;
      for (const c of commands) console.log(`$ ${c.args}\nexit ${c.code}\n${c.lines.join('\n')}`);
      expect(commands.map((c) => c.code)).toEqual([0, 0, 0, 0, 0]);
      expect(commands[3]!.lines.join('\n')).toContain('updated');
    } finally {
      tunnel?.kill();
      const cleanup: Record<string, unknown> = {};
      if (dropletId !== undefined) {
        await api(token, 'DELETE', `/droplets/${dropletId}`);
        cleanup.deletedAt = new Date().toISOString();
        cleanup.minutes = Math.round(((Date.now() - createdAt) / 60_000) * 10) / 10;
      }
      if (keyId !== undefined) await api(token, 'DELETE', `/account/keys/${keyId}`);
      let left: Droplet[] = [];
      for (let i = 0; i < 24; i++) {
        left = (await api<{ droplets: Droplet[] }>(token, 'GET', `/droplets?tag_name=${TAG}&per_page=200`)).droplets;
        if (left.length === 0) break;
        await sleep(5000);
      }
      const keysLeft = (await api<{ ssh_keys: Array<{ name: string }> }>(token, 'GET', '/account/keys?per_page=200')).ssh_keys.filter((k) => k.name.startsWith(TAG));
      cleanup.dropletsTagged = left.map((d) => ({ id: d.id, status: d.status }));
      cleanup.sshKeysNamed = keysLeft.map((k) => k.name);
      evidence.cleanup = cleanup;
      spawnSync('docker', ['rmi', '-f', ref], { stdio: 'ignore' });
      rmSync(dir, { recursive: true, force: true });
      console.log(`L5 evidence: ${JSON.stringify({ ...evidence, commands: undefined })}`);
      if (config.evidenceDir) writeFileSync(join(config.evidenceDir, `l5-${runId}.json`), `${JSON.stringify(evidence, null, 2)}\n`);
      expect(cleanup.dropletsTagged).toEqual([]);
      expect(cleanup.sshKeysNamed).toEqual([]);
    }
  });
});
