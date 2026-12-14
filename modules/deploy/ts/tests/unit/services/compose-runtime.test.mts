import { describe, expect, it } from 'vitest';
import { composeSettings, renderCaddyfile, renderCompose } from '../../../src/index.mts';
import { CONTRACT_RELEASES } from '../../../src/testing/index.mts';
import { composeConfig } from '../../support/worlds.mts';

const [r1] = CONTRACT_RELEASES;

/** The port of the services below. Caddy proxies to it; no test listens on it. */
const WEB_PORT = 3000;

type Doc = { services: Record<string, Record<string, unknown>> };
const render = (extra: Record<string, unknown>): Doc => JSON.parse(renderCompose(composeSettings.parse(composeConfig(extra)), r1)) as Doc;

describe('runtime keys of a service', () => {
  const RUNTIME = {
    restart: 'always',
    healthcheck: { test: ['CMD', 'wget', '-q', '-O', '/dev/null', `http://127.0.0.1:${WEB_PORT}/healthz`], interval: '15s', timeout: '5s', retries: 5, startPeriod: '30s' },
    limits: { cpus: 1.5, memory: '1g' },
    stopGracePeriod: '60s',
    logging: { driver: 'local', options: { 'max-size': '20m', 'max-file': '5' } },
    dependsOn: { stalwart: { condition: 'service_healthy', required: false } },
  };

  it('renders the healthcheck, the limits, the grace period, the log options and depends_on in Compose form', () => {
    const doc = render({ extras: { stalwart: { image: 'example/mail:1.0' } }, services: { web: { port: WEB_PORT, ...RUNTIME } } });
    expect(doc.services.web).toMatchObject({
      restart: 'always',
      healthcheck: { test: RUNTIME.healthcheck.test, interval: '15s', timeout: '5s', retries: 5, start_period: '30s' },
      deploy: { resources: { limits: { cpus: '1.5', memory: '1g' } } },
      stop_grace_period: '60s',
      logging: { driver: 'local', options: { 'max-size': '20m', 'max-file': '5' } },
      depends_on: { stalwart: { condition: 'service_healthy', required: false } },
    });
  });

  it('keeps the old keys and restart for a service that sets none', () => {
    const web = render({}).services.web as Record<string, unknown>;
    expect(Object.keys(web)).toEqual(['image', 'restart', 'env_file', 'ports', 'labels']);
    expect(web.restart).toBe('unless-stopped');
  });

  it('refuses a bad duration, a bad restart policy, and a dependency that names no service', () => {
    expect(composeSettings.safeParse(composeConfig({ services: { web: { port: WEB_PORT, healthcheck: { test: 'true', interval: 'often' } } } })).success).toBe(false);
    expect(composeSettings.safeParse(composeConfig({ services: { web: { port: WEB_PORT, restart: 'sometimes' } } })).success).toBe(false);
    const dep = composeSettings.safeParse(composeConfig({ services: { web: { port: WEB_PORT, dependsOn: { ghost: {} } } } }));
    expect(dep.error?.issues[0]?.path).toEqual(['services', 'web', 'dependsOn', 'ghost']);
    expect(composeSettings.safeParse(composeConfig({ services: { web: { port: WEB_PORT, dependsOn: { web: {} } } } })).success).toBe(false);
  });
});

describe('runtime keys and networks of Caddy', () => {
  it('renders the Caddy healthcheck and limits, and gw_priority on a network', () => {
    const doc = render({
      networks: { edge: {}, core: {} },
      caddy: {
        networks: { edge: { gwPriority: 1 }, core: {} },
        healthcheck: { test: ['CMD', 'wget', '-q', '-O', '/dev/null', `http://127.0.0.1:${WEB_PORT}/config/`], interval: '15s' },
        limits: { cpus: '1.0', memory: '256m' },
        logging: { driver: 'local' },
      },
    });
    expect(doc.services.caddy).toMatchObject({
      networks: { edge: { gw_priority: 1 }, core: {} },
      healthcheck: { interval: '15s' },
      deploy: { resources: { limits: { cpus: '1.0', memory: '256m' } } },
      logging: { driver: 'local' },
      depends_on: ['web'],
    });
  });

  it('keeps the list form of caddy.networks, and refuses a table name that the networks table lacks', () => {
    expect(render({ networks: { core: {} }, caddy: { networks: ['core'] } }).services.caddy?.networks).toEqual(['core']);
    expect(composeSettings.safeParse(composeConfig({ caddy: { networks: { ghost: { gwPriority: 1 } } } })).error?.issues[0]?.path).toEqual(['caddy', 'networks', 0]);
  });

  it('writes the long depends_on form when caddy.dependsOn adds an entry', () => {
    const doc = render({ extras: { stalwart: { image: 'example/mail:1.0' } }, caddy: { dependsOn: { stalwart: { condition: 'service_healthy', required: false } } } });
    expect(doc.services.caddy?.depends_on).toEqual({ web: { condition: 'service_started' }, stalwart: { condition: 'service_healthy', required: false } });
  });

  it('serves h1 and h2 only and publishes no 443/udp with caddy.http3 = false', () => {
    const s = composeSettings.parse(composeConfig({ caddy: { http3: false } }));
    expect(renderCaddyfile(s)).toBe('{\n\tservers {\n\t\tprotocols h1 h2\n\t}\n}\n\napp.example.com {\n\treverse_proxy web:3000\n}\n');
    expect((JSON.parse(renderCompose(s, r1)) as Doc).services.caddy?.ports).toEqual(['80:80', '443:443']);
    expect(render({}).services.caddy?.ports).toEqual(['80:80', '443:443', '443:443/udp']);
  });

  it('puts protocols and the Cloudflare options in one servers block', () => {
    const ranges = { v4: ['173.245.48.0/20'], v6: ['2400:cb00::/32'] };
    const text = renderCaddyfile(composeSettings.parse(composeConfig({ caddy: { http3: false, cloudflareOnly: true, cloudflareRanges: ranges } })));
    expect(text).toContain('\tservers {\n\t\tprotocols h1 h2\n\t\ttrusted_proxies static 173.245.48.0/20 2400:cb00::/32\n\t\tclient_ip_headers Cf-Connecting-Ip\n\t}');
  });
});
