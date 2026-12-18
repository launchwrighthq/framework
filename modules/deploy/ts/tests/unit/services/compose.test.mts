import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { recordedFetch } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { composeSettings, fetchCloudflareRanges, renderCaddyfile, renderCompose, renderEnv, renderNodePrepareScript, type RolloutEvent, versionPath } from '../../../src/index.mts';
import { ComposeSshTarget } from '../../../src/drivers/target/compose-ssh.mts';
import { renderOnceCompose } from '../../../src/services/compose.mts';
import { CONTRACT_RELEASES } from '../../../src/testing/index.mts';
import { phaseClient, phaseHost } from '../../support/phase-host.mts';
import { composeConfig, composeWorld, noSleep, OTHER_DIGEST } from '../../support/worlds.mts';

const [r1, r2, r3] = CONTRACT_RELEASES;
const ups = (cmds: string[]): string[] => cmds.filter((c) => c.includes(' up -d '));

describe('compose files', () => {
  const s = composeSettings.parse(composeConfig());

  it('pins the image by the built digest and publishes ports on 127.0.0.1 only', () => {
    const doc = JSON.parse(renderCompose(s, r1)) as { name: string; services: Record<string, Record<string, unknown>> };
    expect(doc.name).toBe('app');
    expect(doc.services.web).toMatchObject({ image: `ghcr.io/acme/app@${r1.digest}`, ports: ['127.0.0.1:3000:3000'], env_file: ['.env'] });
    expect(doc.services.caddy).toMatchObject({ image: 'caddy:2.10-alpine', volumes: ['/srv/app/caddy:/etc/caddy:ro', 'caddy_data:/data', 'caddy_config:/config'] });
    expect(JSON.stringify(doc)).not.toContain('sekret');
  });

  it('writes one Caddy site per service with a domain', () => {
    expect(renderCaddyfile(s)).toBe('{\n\temail ops@example.com\n}\n\napp.example.com {\n\treverse_proxy web:3000\n}\n');
  });

  it('refuses an env value with a line break, and names the key only', () => {
    expect(() => renderEnv({ A: 'x\nB=injected' })).toThrow(/env key A/);
    expect(() => renderEnv({ A: 'x\nB=injected' })).not.toThrow(/injected/);
  });
});

describe('the Compose file of a one-off run', () => {
  const API_PORT = 4000;
  const s = composeSettings.parse(
    composeConfig({
      networks: { core: { ipam: { config: [{ subnet: '10.231.250.0/24' }] } } },
      volumes: { uploads: {} },
      hostEnv: '/etc/app/app.env',
      services: {
        web: { ...(composeConfig().services as { web: Record<string, unknown> }).web, networks: { core: { ipv4Address: '10.231.250.20' } } },
        api: {
          port: API_PORT,
          networks: { core: { ipv4Address: '10.231.250.10', gwPriority: 1 } },
          environment: { LOG_LEVEL: 'info' },
          volumes: [{ source: 'uploads', target: '/data', readOnly: false }],
        },
      },
    }),
  );
  type Doc = { name: string; services: Record<string, Record<string, unknown>>; networks: unknown; volumes: unknown };

  it('keeps the image, env files, environment, networks and volumes of the service, and drops its fixed address and ports', () => {
    const full = JSON.parse(renderCompose(s, r1)) as Doc;
    const once = JSON.parse(renderOnceCompose(s, r1, 'api')) as Doc;
    expect(full.services.api).toMatchObject({ ports: [`127.0.0.1:${API_PORT}:${API_PORT}`], networks: { core: { ipv4_address: '10.231.250.10', gw_priority: 1 } } });
    // toEqual reads a key set to undefined as an absent key, so ports must be absent from the once file.
    expect(once.services.api).toEqual({ ...full.services.api, ports: undefined, networks: { core: { gw_priority: 1 } } });
    expect(once.services.api).toMatchObject({ image: `ghcr.io/acme/app@${r1.digest}`, env_file: ['.env', '/etc/app/app.env'], environment: { LOG_LEVEL: 'info' }, volumes: [{ type: 'volume', source: 'uploads', target: '/data', read_only: false }] });
    expect([once.name, once.networks, once.volumes]).toEqual([full.name, full.networks, full.volumes]);
  });

  it('leaves every other service as the release Compose file has it', () => {
    const full = JSON.parse(renderCompose(s, r1)) as Doc;
    const once = JSON.parse(renderOnceCompose(s, r1, 'api')) as Doc;
    expect(once.services.web).toEqual(full.services.web);
    expect(once.services.caddy).toEqual(full.services.caddy);
  });

  it('refuses a service that the release Compose file lacks', () => {
    expect(() => renderOnceCompose(s, r1, 'worker')).toThrow(expect.objectContaining({ code: 'deploy.release.migrate', context: { service: 'worker' } }));
  });
});

describe('compose extras and Cloudflare-only ingress', () => {
  const RANGES = { v4: ['173.245.48.0/20', '103.21.244.0/22'], v6: ['2400:cb00::/32'] };
  const MAIL = { image: 'example/mailserver:1.0', ports: ['25:25', '465:465'], volumes: ['mail_data:/var/mail'] };

  it('renders an extra service as it is, next to the app services, with its named volumes', () => {
    const s = composeSettings.parse(composeConfig({ extras: { mail: MAIL }, volumes: { mail_data: {} } }));
    const doc = JSON.parse(renderCompose(s, r1)) as { services: Record<string, Record<string, unknown>>; volumes: Record<string, unknown> };
    expect(doc.services.mail).toEqual({ restart: 'unless-stopped', ...MAIL, labels: { 'dev.launchwright.extra': 'true' } });
    expect(doc.volumes).toEqual({ mail_data: {}, caddy_data: {}, caddy_config: {} });
    expect(doc.services.caddy?.depends_on).toEqual(['web']);
  });

  it('refuses an extra service without an image or with the name of an app service', () => {
    expect(composeSettings.safeParse(composeConfig({ extras: { mail: { ports: ['25:25'] } } })).error?.issues[0]?.path).toEqual(['extras', 'mail', 'image']);
    expect(composeSettings.safeParse(composeConfig({ extras: { web: MAIL } })).error?.issues[0]?.path).toEqual(['extras', 'web']);
  });

  it('rolls out and reads status of the app services only, with an extra service in the file', async () => {
    const { target } = composeWorld({ extras: { mail: MAIL } });
    expect((await target.apply(await target.plan(r1))).status).toBe('applied');
    const status = await target.status();
    expect(status.map((n) => [n.healthy, n.digest])).toEqual(status.map(() => [true, r1.digest]));
  });

  it('closes the connection of a peer outside the ranges of Cloudflare before the proxy', () => {
    const s = composeSettings.parse(composeConfig({ caddy: { email: 'ops@example.com', cloudflareOnly: true, cloudflareRanges: RANGES } }));
    const cf = '173.245.48.0/20 103.21.244.0/22 2400:cb00::/32';
    expect(renderCaddyfile(s)).toBe(
      [
        '{',
        '\temail ops@example.com',
        '\tservers {',
        `\t\ttrusted_proxies static ${cf}`,
        '\t\tclient_ip_headers Cf-Connecting-Ip',
        '\t}',
        '}',
        '',
        'app.example.com {',
        '\troute {',
        `\t\t@not_cloudflare not remote_ip ${cf}`,
        '\t\tabort @not_cloudflare',
        '\t\treverse_proxy web:3000',
        '\t}',
        '}',
        '',
      ].join('\n'),
    );
  });

  it('refuses cloudflareOnly without the ranges and names the command that writes them', () => {
    const issue = composeSettings.safeParse(composeConfig({ caddy: { cloudflareOnly: true } })).error?.issues[0];
    expect(issue?.path).toEqual(['caddy', 'cloudflareRanges']);
    expect(issue?.message).toContain('lw deploy cloudflare-ips');
  });
});

interface SampleCompose {
  stackServices: string[];
  primaryDomain: string;
  settings: Record<string, unknown> & { extras: Record<string, Record<string, unknown>>; volumes: Record<string, unknown>; caddy: Record<string, unknown> };
  caddy: { edgeRanges: string[]; trustedProxies: string; clientIpHeaders: string; notCloudflare: string; abort: string; proxiedSites: Array<{ address: string; upstream: string }> };
}

const sampleApp = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', '..', 'fixtures', 'sample-app', 'compose.json'), 'utf8')) as SampleCompose;

/** The stack settings, with the ranges that the recorded Cloudflare list gives. */
async function sampleAppSettings(): Promise<Record<string, unknown>> {
  const ranges = await fetchCloudflareRanges(recordedFetch('fixtures/http/cloudflare/ips.json'));
  return { ...sampleApp.settings, caddy: { ...sampleApp.settings.caddy, cloudflareRanges: ranges } };
}

describe('a sample host stack with an extra service', () => {
  it('renders the service list of the stack, with the extra service as it is', async () => {
    const s = composeSettings.parse(composeConfig(await sampleAppSettings()));
    const doc = JSON.parse(renderCompose(s, r1)) as { services: Record<string, Record<string, unknown>>; volumes: Record<string, unknown> };
    expect(Object.keys(doc.services).sort()).toEqual([...sampleApp.stackServices].sort());
    for (const [name, extra] of Object.entries(sampleApp.settings.extras)) expect(doc.services[name]).toEqual({ ...extra, labels: { 'dev.launchwright.extra': 'true' } });
    expect(doc.volumes).toMatchObject(sampleApp.settings.volumes);
  });

  it('rolls out and reads status of the app services, never of the extra service', async () => {
    const { target } = composeWorld(await sampleAppSettings());
    expect((await target.apply(await target.plan(r1))).status).toBe('applied');
    const appServices = sampleApp.stackServices.filter((name) => name !== 'caddy' && !(name in sampleApp.settings.extras));
    for (const node of await target.status()) expect(node.containers.map((c) => c.service).sort()).toEqual(appServices.sort());
  });

  it('writes the trusted ranges and the client header of the Caddyfile', async () => {
    const lines = renderCaddyfile(composeSettings.parse(composeConfig(await sampleAppSettings()))).split('\n');
    const servers = lines.indexOf('\tservers {');
    expect(lines.slice(servers + 1, servers + 3)).toEqual([`\t\t${sampleApp.caddy.trustedProxies}`, `\t\t${sampleApp.caddy.clientIpHeaders}`]);
  });

  it('closes a peer outside the Cloudflare ranges before the proxy on each proxied site', async () => {
    const s = composeSettings.parse(composeConfig(await sampleAppSettings()));
    const lines = renderCaddyfile(s).split('\n');
    const edge = new Set(sampleApp.caddy.edgeRanges);
    const notCloudflare = sampleApp.caddy.notCloudflare
      .split(' ')
      .filter((word) => !edge.has(word))
      .join(' ');
    for (const site of sampleApp.caddy.proxiedSites) {
      const address = site.address.replaceAll('{$PRIMARY_DOMAIN}', sampleApp.primaryDomain);
      const start = lines.indexOf(`${address} {`);
      expect(start).toBeGreaterThanOrEqual(0);
      const port = s.services[site.upstream]?.port;
      expect(lines.slice(start + 1, start + 5)).toEqual(['\troute {', `\t\t${notCloudflare}`, `\t\t${sampleApp.caddy.abort}`, `\t\treverse_proxy ${site.upstream}:${String(port)}`]);
    }
  });
});

describe('the key check before rollout', () => {
  const withKeys = (keys: string[], env: Record<string, string> = {}) => ({ ...r1, env, requiredKeys: keys });

  it('stops before any node changes when a node lacks a required key, and names the key only', async () => {
    const { target, ssh } = composeWorld();
    const result = await target.apply(await target.plan(withKeys(['DATABASE_URL', 'STRIPE_KEY'], { DATABASE_URL: 'postgres://sekret@db/app' })));
    expect(result).toMatchObject({ status: 'stopped', code: 'deploy.rollout.keys', reason: 'app-1 lacks STRIPE_KEY in the release env and its host env; no node changed' });
    expect(ssh.host('h1').commands.some((c) => c.includes(' pull '))).toBe(false);
    expect(JSON.stringify(result)).not.toContain('sekret');
  });

  it('accepts a key that the host env file holds, read by name only', async () => {
    const { target, ssh } = composeWorld({ hostEnv: '/etc/app/app.env' });
    for (const h of ['h1', 'h2', 'h3']) ssh.host(h).files.set('/etc/app/app.env', 'STRIPE_KEY=sk_live_sekret\n');
    const result = await target.apply(await target.plan(withKeys(['STRIPE_KEY'])));
    expect(result.status).toBe('applied');
    const compose = JSON.parse(ssh.host('h1').files.get(`/srv/app/releases/${r1.id}/compose.yaml`) as string) as { services: { web: { env_file: string[] } } };
    expect(compose.services.web.env_file).toEqual(['.env', '/etc/app/app.env']);
  });
});

describe('the backup unit', () => {
  it('installs the script, the service and the timer on each node and enables the timer', async () => {
    const { target, ssh } = composeWorld({ backup: { database: {}, volumes: ['uploads'] } });
    expect(await target.installBackup()).toEqual({ unit: 'app-backup', nodes: ['app-1', 'app-2', 'app-3'] });
    const h1 = ssh.host('h1');
    expect([...h1.files.keys()].filter((f) => f.startsWith('/srv/app/backup/')).sort()).toEqual([
      '/srv/app/backup/app-backup.service',
      '/srv/app/backup/app-backup.timer',
      '/srv/app/backup/backup.sh',
    ]);
    expect(h1.units).toEqual(["sudo -n systemctl link '/srv/app/backup/app-backup.service' '/srv/app/backup/app-backup.timer' && sudo -n systemctl enable --now 'app-backup.timer'"]);
  });
});

describe('compose-ssh rollout', () => {
  it('pulls on every node before any node stops, then switches one node at a time', async () => {
    const events: RolloutEvent[] = [];
    const { target } = composeWorld();
    const result = await target.apply(await target.plan(r1), { onEvent: (e) => events.push(e) });
    expect(result.status).toBe('applied');
    expect(events.map((e) => `${e.node} ${e.step}`)).toEqual([
      'app-1 pull',
      'app-2 pull',
      'app-3 pull',
      'app-1 digest',
      'app-2 digest',
      'app-3 digest',
      'app-1 switch',
      'app-1 health',
      'app-1 verify',
      'app-2 switch',
      'app-2 health',
      'app-2 verify',
      'app-3 switch',
      'app-3 health',
      'app-3 verify',
    ]);
  });

  it('writes the Caddyfile into the folder that the caddy service mounts', async () => {
    // A single-file bind mount keeps the inode of its first file, so the running Caddy would never read a renamed file.
    const { target, ssh } = composeWorld();
    await target.apply(await target.plan(r1));
    const h1 = ssh.host('h1');
    const compose = JSON.parse(h1.files.get(`/srv/app/releases/${r1.id}/compose.yaml`) as string) as { services: { caddy: { volumes: string[] } } };
    const [source, mountPoint] = (compose.services.caddy.volumes[0] as string).split(':') as [string, string];
    expect(mountPoint).toBe('/etc/caddy');
    expect(h1.dirs.has(source)).toBe(true);
    expect(h1.files.get(`${source}/Caddyfile`)).toBe(renderCaddyfile(composeSettings.parse(composeConfig())));
  });

  it('a pulled digest that differs from the build stops before the first node, and no node switches', async () => {
    const { target, ssh } = composeWorld();
    await target.apply(await target.plan(r1));
    for (const h of ssh.hosts.values()) h.commands.length = 0;
    ssh.host('h2').pullAs = OTHER_DIGEST;
    const result = await target.apply(await target.plan(r2));
    expect(result).toMatchObject({ status: 'stopped', code: 'deploy.rollout.digest' });
    expect(result.reason).toContain(`app-2 pulled ${OTHER_DIGEST}, the build is ${r2.digest}`);
    expect(result.nodes.map((n) => n.outcome)).toEqual(['skipped', 'failed', 'skipped']);
    for (const h of ssh.hosts.values()) {
      expect(ups(h.commands)).toEqual([]);
      expect(h.running?.digest).toBe(r1.digest);
    }
  });

  it('the rollout stops at the first unhealthy node, reverts it, and leaves the rest on the old release', async () => {
    const { target, ssh } = composeWorld();
    await target.apply(await target.plan(r1));
    for (const h of ssh.hosts.values()) h.commands.length = 0;
    ssh.host('h2').unhealthyDigests.add(r2.digest);
    const result = await target.apply(await target.plan(r2));
    expect(result).toMatchObject({ status: 'stopped', code: 'deploy.rollout.unhealthy' });
    expect(result.nodes).toEqual([
      { node: 'app-1', outcome: 'updated' },
      { node: 'app-2', outcome: 'reverted', detail: 'back on r1' },
      { node: 'app-3', outcome: 'skipped' },
    ]);
    expect(ssh.host('h1').running).toMatchObject({ release: 'r2', digest: r2.digest });
    expect(ssh.host('h2').running).toMatchObject({ release: 'r1', digest: r1.digest });
    expect(ssh.host('h3').running).toMatchObject({ release: 'r1', digest: r1.digest });
    expect(ups(ssh.host('h3').commands)).toEqual([]);
    expect(ssh.host('h2').files.get('/srv/app/current')).toBe('r1');
  });

  it('a failed pull stops before any node switches', async () => {
    const { target, ssh } = composeWorld();
    ssh.host('h3').failPull = true;
    const result = await target.apply(await target.plan(r1));
    expect(result).toMatchObject({ status: 'stopped', code: 'deploy.rollout.prepare' });
    for (const h of ssh.hosts.values()) expect(ups(h.commands)).toEqual([]);
  });

  it('a node with no earlier release that fails the gate is failed, not reverted', async () => {
    const { target, ssh } = composeWorld();
    ssh.host('h1').unhealthyDigests.add(r1.digest);
    const result = await target.apply(await target.plan(r1));
    expect(result.nodes.map((n) => n.outcome)).toEqual(['failed', 'skipped', 'skipped']);
  });

  it('sends env values through stdin only, into a mode 0600 file, never in a command line', async () => {
    const { target, ssh } = composeWorld();
    await target.apply(await target.plan(r3));
    const h1 = ssh.host('h1');
    expect(h1.files.get('/srv/app/releases/r3/.env')).toBe('DATABASE_URL=postgres://app:sekret@db/app\n');
    expect(h1.commands.join('\n')).not.toContain('sekret');
    expect(h1.commands.filter((c) => c.startsWith('umask 077 && cat > '))).toHaveLength(4);
  });

  it('status reads each node from its containers, its current file and its GET /version', async () => {
    const { target } = composeWorld();
    await target.apply(await target.plan(r1));
    const [first] = await target.status();
    expect(first).toEqual({
      node: 'app-1',
      release: 'r1',
      digest: r1.digest,
      envDigest: expect.stringMatching(/^sha256:[a-f0-9]{64}$/),
      healthy: true,
      containers: [{ service: 'web', state: 'running', health: 'healthy', digest: r1.digest }],
      reports: null,
    });
  });

  it('an unreachable node reads unhealthy with the reason, and the others still read', async () => {
    const { target, ssh } = composeWorld();
    await target.apply(await target.plan(r1));
    ssh.hosts.delete('h3');
    const status = await target.status();
    expect(status.map((n) => n.healthy)).toEqual([true, true, false]);
    expect(status[2]?.detail).toContain('ECONNREFUSED');
  });

  it('a target without nodes or services is a config error that names the key', async () => {
    const { target } = composeWorld({ nodes: [] });
    await expect(target.plan(r1)).rejects.toMatchObject({ code: 'deploy.target.config', context: { key: 'nodes' } });
  });

  it('refuses a plan of another target', async () => {
    const a = composeWorld();
    const b = composeWorld({ target: 'staging' });
    await expect(b.target.apply(await a.target.plan(r1))).rejects.toMatchObject({ code: 'deploy.plan.stale' });
  });
});

describe('compose-ssh GET /version', () => {
  const STAMP = { version: '1.4.0', release: '1842-a1b2c3d', commit: `a1b2c3d${'4'.repeat(33)}`, builtAt: '2026-11-20T10:31:07Z' };

  it('reads the stamp that the app answers beside its health path', async () => {
    const { target, ssh } = composeWorld();
    for (const host of ssh.hosts.values()) host.versionBody = JSON.stringify(STAMP);
    expect((await target.apply(await target.plan(r1))).status).toBe('applied');
    expect((await target.status()).map((n) => n.reports)).toEqual([STAMP, STAMP, STAMP]);
    const { web } = composeConfig().services as { web: { port: number } };
    expect(ssh.hosts.get('h1')?.commands.at(-1)).toBe(`curl -fsS --max-time 5 'http://127.0.0.1:${web.port}/version'`);
  });

  it('reports no stamp for a node whose app answers 404 or a body that is no stamp', async () => {
    const { target, ssh } = composeWorld();
    ssh.hosts.get('h2')!.versionBody = '{"release":"r1"}';
    expect((await target.apply(await target.plan(r1))).status).toBe('applied');
    expect((await target.status()).map((n) => n.reports)).toEqual([null, null, null]);
  });

  it('leaves the stamp out when no app service has a health path', async () => {
    const { web } = composeConfig().services as { web: { port: number } };
    const { target } = composeWorld({ services: { web: { port: web.port } } });
    expect((await target.apply(await target.plan(r1))).status).toBe('applied');
    expect((await target.status()).map((n) => 'reports' in n)).toEqual([false, false, false]);
  });

  it.each([
    ['/health', '/version'],
    ['/api/health', '/api/version'],
    ['/', '/version'],
  ])('puts GET /version beside the health path %s', (health, want) => {
    expect(versionPath(health)).toBe(want);
  });
});

describe('keys of an extra service', () => {
  const RABBIT = { image: 'rabbitmq:4.1-management-alpine', env_file: ['rabbitmq.env'] };
  const extraEnv = { rabbitmq: { RABBITMQ_DEFAULT_USER: 'RABBITMQ_USER', RABBITMQ_DEFAULT_PASS: 'RABBITMQ_PASSWORD' } };
  const withKeys = { ...r1, extraEnv: { rabbitmq: { RABBITMQ_DEFAULT_USER: 'acme', RABBITMQ_DEFAULT_PASS: 'rabbit-sekret' } } };
  const file = `/srv/app/releases/${r1.id}/${['.env', 'extra', 'rabbitmq'].join('.')}`;

  it('adds the extra env file to the env files of the extra, after the files it names', () => {
    const doc = JSON.parse(renderCompose(composeSettings.parse(composeConfig({ extras: { rabbitmq: RABBIT }, extraEnv })), withKeys)) as { services: Record<string, Record<string, unknown>> };
    expect(doc.services.rabbitmq?.env_file).toEqual(['rabbitmq.env', ['.env', 'extra', 'rabbitmq'].join('.')]);
    expect(JSON.stringify(doc)).not.toContain('sekret');
  });

  it('refuses extraEnv of a name that is not an extra service', () => {
    expect(composeSettings.safeParse(composeConfig({ extras: { rabbitmq: RABBIT }, extraEnv: { ghost: { A: 'B' } } })).error?.issues[0]?.path).toEqual(['extraEnv', 'ghost']);
  });

  it('writes the mapped values beside the release env through stdin into a mode 0600 file', async () => {
    const { target, ssh } = composeWorld({ extras: { rabbitmq: RABBIT }, extraEnv });
    expect((await target.apply(await target.plan(withKeys))).status).toBe('applied');
    const h1 = ssh.host('h1');
    expect(h1.files.get(file)).toBe('RABBITMQ_DEFAULT_USER=acme\nRABBITMQ_DEFAULT_PASS=rabbit-sekret\n');
    expect(h1.commands.filter((c) => c.includes(file))).toEqual([`umask 077 && cat > '${file}.lw-tmp' && mv -f '${file}.lw-tmp' '${file}'`]);
    expect(h1.commands.join('\n')).not.toContain('sekret');
  });
});

describe('node prepare', () => {
  it('renders an idempotent install script with the apt repository and the version holds', () => {
    const script = renderNodePrepareScript();
    expect(script.startsWith('#!/usr/bin/env bash')).toBe(true);
    expect(script).toContain('https://download.docker.com/linux/${ID}');
    expect(script).toContain('apt-mark hold docker-ce docker-ce-cli docker-compose-plugin');
    expect(script.trimEnd().endsWith('docker compose version')).toBe(true);
  });

  it('installs the pinned docker and the folder on a fresh node', async () => {
    const { target, ssh } = composeWorld();
    const result = await target.prepareNode('app-1');
    expect(result).toMatchObject({ node: 'app-1', outcome: 'prepared', compose: '2.29.7' });
    const h = ssh.host('h1');
    expect(h.docker).toEqual({ engine: '27.3.1', compose: '2.29.7' });
    expect(h.dirs.has('/srv/app')).toBe(true);
  });

  it('reports unchanged on a second run and starts no install', async () => {
    const { target, ssh } = composeWorld();
    await target.prepareNode('app-1');
    const h = ssh.host('h1');
    h.commands.length = 0;
    const result = await target.prepareNode('app-1');
    expect(result.outcome).toBe('unchanged');
    expect(h.commands.some((c) => c.startsWith('sudo -n bash '))).toBe(false);
  });

  it('throws deploy.node.prepare when docker compose is absent after the install', async () => {
    const { target, ssh } = composeWorld();
    ssh.host('h1').brokenCompose = true;
    await expect(target.prepareNode('app-1')).rejects.toMatchObject({ code: 'deploy.node.prepare', context: { node: 'app-1' } });
  });
});

describe('sudo', () => {
  it('leaves sudo off when the target does not set it', () => {
    expect(composeSettings.parse(composeConfig()).sudo).toBe(false);
  });

  it('runs every command of a rollout as root, with the env file on stdin', async () => {
    const { target, ssh } = composeWorld({ sudo: true });
    const r1 = CONTRACT_RELEASES[0];
    const release = { ...r1, env: { DATABASE_URL: 'postgres://db/app' } };
    expect((await target.apply(await target.plan(release))).status).toBe('applied');
    const h = ssh.host('h1');
    expect(h.commands.length).toBeGreaterThan(0);
    expect(h.rootCommands).toEqual(h.commands);
    expect(h.files.get(`/srv/app/releases/${release.id}/.env`)).toBe('DATABASE_URL=postgres://db/app\n');
    expect(h.commands.some((c) => c.includes('up -d --remove-orphans'))).toBe(true);
  });

  it('logs the registry in as root and gives a new folder to root', async () => {
    const { target, ssh } = composeWorld({ sudo: true });
    await target.prepareNode('app-1');
    await target.registryLogin('app-1', { registry: 'ghcr.io', user: 'bot', token: 'read-token' }, false);
    const h = ssh.host('h1');
    expect(h.rootCommands.find((c) => c.startsWith('sudo -n bash '))?.endsWith(" '/srv/app' 'root'")).toBe(true);
    expect(h.rootCommands.some((c) => c.startsWith("docker login 'ghcr.io'"))).toBe(true);
    expect(h.logins).toEqual(['ghcr.io bot']);
  });

  it('sends no command through sudo when it is off', async () => {
    const { target, ssh } = composeWorld();
    await target.apply(await target.plan(CONTRACT_RELEASES[0]));
    expect(ssh.host('h1').rootCommands).toEqual([]);
  });
});

/** The port of the services below. Caddy proxies to it; no test listens on it. */
const WEB_PORT = 3000;

describe('compose hosts, paths, networks and Caddy options', () => {
  const settings = (extra: Record<string, unknown>) => composeSettings.parse(composeConfig({ caddy: {}, ...extra }));
  const RANGES = { v4: ['173.245.48.0/20'], v6: ['2400:cb00::/32'] };
  const SPLIT = {
    web: { port: WEB_PORT, domains: ['example.com', 'www.example.com'], paths: ['/api/*', '/health'] },
    site: { port: WEB_PORT + 1, domain: 'example.com', domains: ['www.example.com'] },
    api: { port: WEB_PORT + 2, domain: 'api.example.com' },
  };

  it('keeps the Caddyfile of a service with one domain as it was', () => {
    expect(renderCaddyfile(settings({ caddy: { email: 'ops@example.com' } }))).toBe('{\n\temail ops@example.com\n}\n\napp.example.com {\n\treverse_proxy web:3000\n}\n');
  });

  it('serves several host names with one site, and splits a host by path with the catch-all last', () => {
    expect(renderCaddyfile(settings({ services: SPLIT }))).toBe(
      [
        'example.com, www.example.com {',
        '\t@web path /api/* /health',
        '\thandle @web {',
        '\t\treverse_proxy web:3000',
        '\t}',
        '\thandle {',
        '\t\treverse_proxy site:3001',
        '\t}',
        '}',
        '',
        'api.example.com {',
        '\treverse_proxy api:3002',
        '}',
        '',
      ].join('\n'),
    );
  });

  it('puts the Cloudflare check before the path handlers of a split site', () => {
    const lines = renderCaddyfile(settings({ services: SPLIT, caddy: { cloudflareOnly: true, cloudflareRanges: RANGES } })).split('\n');
    const site = lines.slice(lines.indexOf('example.com, www.example.com {'));
    expect(site.slice(1, 4)).toEqual(['\troute {', '\t\t@not_cloudflare not remote_ip 173.245.48.0/20 2400:cb00::/32', '\t\tabort @not_cloudflare']);
    expect(site[4]).toBe('\t\t@web path /api/* /health');
  });

  it('refuses two services that answer every path of one host, and paths without a host', () => {
    const clash = composeSettings.safeParse(composeConfig({ services: { a: { port: WEB_PORT, domain: 'x.example.com' }, b: { port: WEB_PORT + 1, domains: ['x.example.com'] } } }));
    expect(clash.error?.issues[0]?.message).toContain('both answer every path of x.example.com');
    expect(composeSettings.safeParse(composeConfig({ services: { a: { port: WEB_PORT, paths: ['/a'] } } })).error?.issues[0]?.path).toEqual(['services', 'a', 'paths']);
    expect(composeSettings.safeParse(composeConfig({ services: { a: { domains: ['x.example.com'] } } })).error?.issues[0]?.path).toEqual(['services', 'a', 'port']);
  });

  it('renders on-demand TLS with its ask URL and a catch-all site', () => {
    const text = renderCaddyfile(settings({ caddy: { onDemandTls: { ask: 'http://web:3000/internal/tls-ask', proxy: 'web:3000' } } }));
    expect(text.startsWith('{\n\ton_demand_tls {\n\t\task http://web:3000/internal/tls-ask\n\t}\n}\n')).toBe(true);
    expect(text).toContain('https:// {\n\ttls {\n\t\ton_demand\n\t}\n\treverse_proxy web:3000\n}\n');
    expect(renderCaddyfile(settings({ caddy: { onDemandTls: { ask: 'http://web:3000/ok' } } }))).toContain('\trespond 404\n}');
  });

  it('renders extra certificate names as sites that answer 404 or proxy', () => {
    const text = renderCaddyfile(settings({ caddy: { certificates: ['mail.example.com', { host: 'mx.example.com', proxy: 'stalwart:8080' }] } }));
    expect(text).toContain('mail.example.com {\n\trespond 404\n}\n');
    expect(text).toContain('mx.example.com {\n\treverse_proxy stalwart:8080\n}\n');
  });

  it('runs Caddy for a target with certificates and no service domain', () => {
    const s = settings({ services: { web: { port: WEB_PORT } }, caddy: { certificates: ['mail.example.com'] } });
    expect((JSON.parse(renderCompose(s, r1)) as { services: Record<string, unknown> }).services.caddy).toBeDefined();
  });

  it('gives a service extra_hosts and networks with a fixed address, and renders the networks table', () => {
    const s = settings({
      networks: { core: { ipam: { config: [{ subnet: '10.231.250.0/24' }] } } },
      services: { web: { port: WEB_PORT, domain: 'x.example.com', extraHosts: ['stalwart:10.231.250.1'], networks: { core: { ipv4Address: '10.231.250.10' } } } },
      caddy: { networks: ['core'], extraHosts: ['stalwart:10.231.250.1'] },
    });
    const doc = JSON.parse(renderCompose(s, r1)) as { services: Record<string, Record<string, unknown>>; networks: unknown };
    expect(doc.services.web).toMatchObject({ extra_hosts: ['stalwart:10.231.250.1'], networks: { core: { ipv4_address: '10.231.250.10' } } });
    expect(doc.services.caddy).toMatchObject({ extra_hosts: ['stalwart:10.231.250.1'], networks: ['core'] });
    expect(doc.networks).toEqual({ core: { ipam: { config: [{ subnet: '10.231.250.0/24' }] } } });
  });

  it('refuses a network that the table lacks, a bad address and a bad extra_hosts entry', () => {
    const net = composeSettings.safeParse(composeConfig({ services: { web: { port: WEB_PORT, networks: { core: {} } } } }));
    expect(net.error?.issues[0]?.path).toEqual(['services', 'web', 'networks', 'core']);
    expect(composeSettings.safeParse(composeConfig({ networks: { core: {} }, services: { web: { port: WEB_PORT, networks: { core: { ipv4Address: '::1' } } } } })).success).toBe(false);
    expect(composeSettings.safeParse(composeConfig({ services: { web: { port: WEB_PORT, extraHosts: ['no-address'] } } })).success).toBe(false);
  });

  it('renders no new key for a service that sets none', () => {
    const doc = JSON.parse(renderCompose(settings({}), r1)) as { services: Record<string, Record<string, unknown>>; networks?: unknown };
    expect(Object.keys(doc.services.web as object)).toEqual(['image', 'restart', 'env_file', 'ports', 'labels']);
    expect(doc.networks).toBeUndefined();
  });
});

type Doc = { services: Record<string, Record<string, unknown>> };
const render = (extra: Record<string, unknown>): Doc => JSON.parse(renderCompose(composeSettings.parse(composeConfig(extra)), r1)) as Doc;

describe('env keys of an app service', () => {
  const extraEnv = { web: { INTERNAL_API_TOKEN: 'INTERNAL_API_TOKEN' } };
  const withKeys = { ...r1, extraEnv: { web: { INTERNAL_API_TOKEN: 'internal-sekret' } } };
  const file = `/srv/app/releases/${r1.id}/${['.env', 'extra', 'web'].join('.')}`;

  it('adds the extra env file to the env files of the service, last', () => {
    expect(render({ extraEnv }).services.web?.env_file).toEqual(['.env', ['.env', 'extra', 'web'].join('.')]);
    expect(render({ extraEnv, hostEnv: '/etc/app/app.env' }).services.web?.env_file).toEqual(['.env', '/etc/app/app.env', ['.env', 'extra', 'web'].join('.')]);
  });

  it('gives a service with no extraEnv entry the env files it had', () => {
    expect(render({}).services.web?.env_file).toEqual(['.env']);
  });

  it('refuses extraEnv of a name that is no service and no extra', () => {
    expect(composeSettings.safeParse(composeConfig({ extraEnv: { ghost: { A: 'B' } } })).error?.issues[0]?.path).toEqual(['extraEnv', 'ghost']);
  });

  it('writes the mapped values to that service only, through stdin into a mode 0600 file', async () => {
    const { target, ssh } = composeWorld({ extraEnv });
    expect((await target.apply(await target.plan(withKeys))).status).toBe('applied');
    const h1 = ssh.host('h1');
    expect(h1.files.get(file)).toBe('INTERNAL_API_TOKEN=internal-sekret\n');
    expect(h1.files.get(`/srv/app/releases/${r1.id}/.env`)).not.toContain('internal-sekret');
    expect(h1.commands.join('\n')).not.toContain('internal-sekret');
  });
});

describe('per-host paths of a service', () => {
  const settings = (services: Record<string, unknown>) => composeSettings.parse(composeConfig({ caddy: {}, services }));
  const API = { port: WEB_PORT, domain: 'api.example.com', domains: ['manage.example.com'], hostPaths: { 'manage.example.com': ['/api/*'] } };

  it('routes one host of a service by path and the other host to all paths', () => {
    const text = renderCaddyfile(settings({ api: API, admin: { port: WEB_PORT + 1, hostPort: false, domain: 'manage.example.com' } }));
    expect(text).toBe(
      [
        'api.example.com {',
        `\treverse_proxy api:${WEB_PORT}`,
        '}',
        '',
        'manage.example.com {',
        '\t@api path /api/*',
        '\thandle @api {',
        `\t\treverse_proxy api:${WEB_PORT}`,
        '\t}',
        '\thandle {',
        `\t\treverse_proxy admin:${WEB_PORT + 1}`,
        '\t}',
        '}',
        '',
      ].join('\n'),
    );
  });

  it('lets an empty list answer every path of one host while paths limit the others', () => {
    const text = renderCaddyfile(settings({ api: { port: WEB_PORT, domains: ['a.example.com', 'b.example.com'], paths: ['/v1/*'], hostPaths: { 'a.example.com': [] } } }));
    expect(text).toContain(`a.example.com {\n\treverse_proxy api:${WEB_PORT}\n}`);
    expect(text).toContain('b.example.com {\n\t@api path /v1/*');
  });

  it('counts hostPaths when it looks for two services that answer every path', () => {
    const clash = composeSettings.safeParse(composeConfig({ services: { ...{ a: { port: WEB_PORT, domain: 'x.example.com' } }, b: { port: WEB_PORT + 1, domain: 'x.example.com', paths: ['/b'], hostPaths: { 'x.example.com': [] } } } }));
    expect(clash.error?.issues[0]?.message).toContain('both answer every path of x.example.com');
  });

  it('refuses a hostPaths key that is no host of the service', () => {
    const error = composeSettings.safeParse(composeConfig({ services: { api: { ...API, hostPaths: { 'ghost.example.com': ['/x'] } } } })).error?.issues[0];
    expect(error?.path).toEqual(['services', 'api', 'hostPaths', 'ghost.example.com']);
  });
});

describe('image prune after a release', () => {
  const HOSTS = ['h1', 'h2', 'h3'];
  const world = (extra: Record<string, unknown> = {}) => {
    const ssh = phaseClient(HOSTS);
    return { target: new ComposeSshTarget(composeConfig(extra), { ssh, sleep: noSleep }), ssh };
  };

  it('prunes the dangling images of each node once the last node runs the release', async () => {
    const { target, ssh } = world({ prune: true });
    expect((await target.apply(await target.plan(r1))).status).toBe('applied');
    for (const host of HOSTS) {
      const h = phaseHost(ssh, host);
      expect([h.prunes, h.commands.at(-1)]).toEqual([1, 'docker image prune -f']);
    }
  });

  it('runs no prune on a target without prune', async () => {
    const { target, ssh } = world();
    await target.apply(await target.plan(r1));
    for (const host of HOSTS) expect(phaseHost(ssh, host).prunes).toBe(0);
  });

  it('runs no prune after a stopped rollout', async () => {
    const { target, ssh } = world({ prune: true });
    phaseHost(ssh, 'h2').unhealthyDigests.add(r1.digest);
    expect((await target.apply(await target.plan(r1))).status).toBe('stopped');
    for (const host of HOSTS) expect(phaseHost(ssh, host).prunes).toBe(0);
  });

  it('keeps the release applied and names a failed prune in the node detail', async () => {
    // FakeDockerHost answers no prune command, so each prune exits 127.
    const { target } = composeWorld({ prune: true });
    const result = await target.apply(await target.plan(r1));
    expect(result.status).toBe('applied');
    const detail = (node: string): string => `image prune failed: ${node}: docker image prune failed (exit 127): fake docker host: unknown command: docker image prune -f`;
    expect(result.nodes).toEqual(['app-1', 'app-2', 'app-3'].map((node) => ({ node, outcome: 'updated', detail: detail(node) })));
  });
});
