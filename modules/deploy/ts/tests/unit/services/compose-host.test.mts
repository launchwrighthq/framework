import { describe, expect, it } from 'vitest';
import { ComposeNodes, composeSettings, renderCaddyfile, renderCompose } from '../../../src/index.mts';
import { CONTRACT_RELEASES, FakeSshClient } from '../../../src/testing/index.mts';
import { composeConfig, composeWorld } from '../../support/worlds.mts';

const [r1] = CONTRACT_RELEASES;
/** The ports of the web and console services. No test listens on them. */
const WEB_PORT = 3000;
const CONSOLE_PORT = 8086;
const LAN = '192.0.2.10';
const TAILNET_V6 = 'fd7a:115c:a1e0::1';

type ComposeDoc = { services: Record<string, Record<string, unknown>>; volumes?: Record<string, unknown> };
const render = (extra: Record<string, unknown>): ComposeDoc => JSON.parse(renderCompose(composeSettings.parse(composeConfig(extra)), r1)) as ComposeDoc;
const issueOf = (extra: Record<string, unknown>) => composeSettings.safeParse(composeConfig(extra)).error?.issues[0];
const consoleWith = (svc: Record<string, unknown>) => ({ services: { web: { port: WEB_PORT, health: '/health', domain: 'app.example.com' }, console: { port: CONSOLE_PORT, ...svc } } });
const pulls = (cmds: string[]): string[] => cmds.filter((c) => c.endsWith(' pull --quiet'));

describe('publish addresses of a compose service', () => {
  it('publishes the port on 127.0.0.1 and then on each publish address', () => {
    const doc = render(consoleWith({ publish: [LAN, TAILNET_V6] }));
    expect(doc.services.console?.ports).toEqual([`127.0.0.1:${CONSOLE_PORT}:${CONSOLE_PORT}`, `${LAN}:${CONSOLE_PORT}:${CONSOLE_PORT}`, `[${TAILNET_V6}]:${CONSOLE_PORT}:${CONSOLE_PORT}`]);
  });

  it('refuses a wildcard address at the publish key and names domain and Caddy', () => {
    for (const wildcard of ['0.0.0.0', '::']) {
      const issue = issueOf(consoleWith({ publish: [wildcard] }));
      expect(issue?.path).toEqual(['services', 'console', 'publish']);
      expect(issue?.message).toContain('domain');
    }
  });

  it('refuses a duplicate address and a value that is no IP address', () => {
    expect(issueOf(consoleWith({ publish: [LAN, LAN] }))?.path).toEqual(['services', 'console', 'publish']);
    expect(issueOf(consoleWith({ publish: ['lan.example.com'] }))?.path).toEqual(['services', 'console', 'publish']);
  });

  it('refuses a publish address on a service without a port', () => {
    expect(issueOf({ services: { worker: { publish: [LAN] } } })?.path).toEqual(['services', 'worker', 'port']);
  });

  it('stops the rollout before the pull when a node does not hold the address', async () => {
    const { target, ssh } = composeWorld(consoleWith({ publish: [LAN] }));
    for (const h of ['h1', 'h3']) ssh.host(h).addresses.add(LAN);
    const result = await target.apply(await target.plan(r1));
    expect(result).toMatchObject({ status: 'stopped', code: 'deploy.rollout.prepare' });
    expect(result.reason).toContain(`app-2 does not hold ${LAN} (service console)`);
    expect(pulls(ssh.host('h2').commands)).toEqual([]);
    for (const h of ssh.hosts.values()) expect(h.running).toBeNull();
  });

  it('throws deploy.target.publish from prepare and names the node, the service and the address', async () => {
    const ssh = new FakeSshClient(['h1', 'h2', 'h3']);
    const nodes = new ComposeNodes(composeSettings.parse(composeConfig(consoleWith({ publish: [LAN] }))), ssh, 'deploy');
    await expect(nodes.prepare('app-1', r1)).rejects.toMatchObject({ code: 'deploy.target.publish', context: { node: 'app-1', missing: [{ service: 'console', address: LAN }] } });
    expect(pulls(ssh.host('h1').commands)).toEqual([]);
  });

  it('applies when every node holds each publish address', async () => {
    const { target, ssh } = composeWorld(consoleWith({ publish: [LAN] }));
    for (const h of ssh.hosts.values()) h.addresses.add(LAN);
    expect((await target.apply(await target.plan(r1))).status).toBe('applied');
  });
});

describe('volumes of a compose service', () => {
  const KEY = '/etc/acme/keys/node.key';
  const DATA = '/srv/acme/data';
  const mounts = (extra: Record<string, unknown> = {}) => ({
    services: { web: { port: WEB_PORT, health: '/health', domain: 'app.example.com', volumes: [{ source: KEY, target: '/run/keys/node' }, { source: DATA, target: '/app/data' }, { source: 'cache', target: '/app/cache', readOnly: false }] } },
    volumes: { cache: {} },
    ...extra,
  });

  it('renders a host path as a read-only bind that creates no host path, and a name as a volume', () => {
    const doc = render(mounts());
    expect(doc.services.web?.volumes).toEqual([
      { type: 'bind', source: KEY, target: '/run/keys/node', read_only: true, bind: { create_host_path: false } },
      { type: 'bind', source: DATA, target: '/app/data', read_only: true, bind: { create_host_path: false } },
      { type: 'volume', source: 'cache', target: '/app/cache', read_only: false },
    ]);
    expect(doc.volumes).toMatchObject({ cache: {} });
  });

  it('refuses a source that is neither an absolute path nor a named volume of the target', () => {
    for (const source of ['ghost', 'relative/path']) {
      expect(issueOf({ services: { web: { port: WEB_PORT, volumes: [{ source, target: '/data' }] } } })?.path).toEqual(['services', 'web', 'volumes', 0, 'source']);
    }
  });

  it('refuses two mounts with one container target', () => {
    const volumes = [
      { source: KEY, target: '/data' },
      { source: DATA, target: '/data' },
    ];
    expect(issueOf({ services: { web: { port: WEB_PORT, volumes } } })?.path).toEqual(['services', 'web', 'volumes', 1, 'target']);
  });

  it('stops the rollout before the pull when a node lacks a host path, and names the node and the paths', async () => {
    const { target, ssh } = composeWorld(mounts());
    for (const h of ssh.hosts.values()) h.files.set(KEY, '');
    const result = await target.apply(await target.plan(r1));
    expect(result).toMatchObject({ status: 'stopped', code: 'deploy.rollout.prepare' });
    expect(result.reason).toContain(`app-1 lacks the host paths ${DATA}`);
    for (const h of ssh.hosts.values()) expect(pulls(h.commands)).toEqual([]);
  });

  it('throws deploy.target.mount from prepare with the missing paths only', async () => {
    const ssh = new FakeSshClient(['h1', 'h2', 'h3']);
    ssh.host('h1').files.set(DATA, '');
    const nodes = new ComposeNodes(composeSettings.parse(composeConfig(mounts())), ssh, 'deploy');
    await expect(nodes.prepare('app-1', r1)).rejects.toMatchObject({ code: 'deploy.target.mount', context: { node: 'app-1', paths: [KEY] } });
  });

  it('applies when every node holds each host path', async () => {
    const { target, ssh } = composeWorld(mounts());
    for (const h of ssh.hosts.values()) for (const p of [KEY, DATA]) h.files.set(p, '');
    expect((await target.apply(await target.plan(r1))).status).toBe('applied');
  });
});

describe('published ports of a service', () => {
  const two = (b: Record<string, unknown>) => ({ services: { web: { port: WEB_PORT }, site: { port: WEB_PORT, ...b } } });

  it('publishes the container port on 127.0.0.1 when hostPort is unset', () => {
    expect(render({}).services.web?.ports).toEqual([`127.0.0.1:${WEB_PORT}:${WEB_PORT}`]);
  });

  it('publishes a chosen host port, also on the publish addresses', () => {
    const doc = render({ services: { web: { port: WEB_PORT, hostPort: WEB_PORT + 7, publish: ['10.0.0.5'] } } });
    expect(doc.services.web?.ports).toEqual([`127.0.0.1:${WEB_PORT + 7}:${WEB_PORT}`, `10.0.0.5:${WEB_PORT + 7}:${WEB_PORT}`]);
  });

  it('publishes nothing with hostPort = false, and Caddy still proxies to the container port', () => {
    const s = composeSettings.parse(composeConfig({ services: { web: { port: WEB_PORT, hostPort: false, domain: 'app.example.com' } } }));
    expect(Object.keys((JSON.parse(renderCompose(s, r1)) as ComposeDoc).services.web as object)).not.toContain('ports');
    expect(renderCaddyfile(s)).toContain(`reverse_proxy web:${WEB_PORT}`);
  });

  it('refuses two services on one host port, and names the services', () => {
    const error = composeSettings.safeParse(composeConfig(two({}))).error?.issues[0];
    expect(error?.path).toEqual(['services']);
    expect(error?.message).toContain(`127.0.0.1:${WEB_PORT} (web, site)`);
    expect(composeSettings.safeParse(composeConfig(two({ hostPort: WEB_PORT + 1 }))).success).toBe(true);
    expect(composeSettings.safeParse(composeConfig(two({ hostPort: false }))).success).toBe(true);
  });

  it('refuses hostPort = false with a health path or a publish address, and a host port with no port', () => {
    expect(composeSettings.safeParse(composeConfig({ services: { web: { port: WEB_PORT, hostPort: false, health: '/health' } } })).error?.issues[0]?.path).toEqual(['services', 'web', 'hostPort']);
    expect(composeSettings.safeParse(composeConfig({ services: { web: { port: WEB_PORT, hostPort: false, publish: ['10.0.0.5'] } } })).error?.issues[0]?.path).toEqual(['services', 'web', 'hostPort']);
    expect(composeSettings.safeParse(composeConfig({ services: { web: { hostPort: WEB_PORT } } })).error?.issues[0]?.path).toEqual(['services', 'web', 'port']);
  });

  it('probes the health path on the host port', async () => {
    const { target, ssh } = composeWorld({ services: { web: { port: WEB_PORT, hostPort: WEB_PORT + 7, health: '/health', domain: 'app.example.com' } } });
    expect((await target.apply(await target.plan(r1))).status).toBe('applied');
    expect(ssh.host('h1').commands.some((c) => c.includes(`http://127.0.0.1:${WEB_PORT + 7}/health`))).toBe(true);
    expect(ssh.host('h1').commands.some((c) => c.includes(`http://127.0.0.1:${WEB_PORT}/health`))).toBe(false);
  });
});
