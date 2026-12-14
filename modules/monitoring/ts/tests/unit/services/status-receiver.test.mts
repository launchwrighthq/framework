import { type App, createApp, jsonLogger } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { ALERTMANAGER_FILE, MONITORING, monitoringProvider, renderStack, STATUS_ALERTMANAGER_PATH, statusReceiverOf } from '../../../src/index.mts';
import { fullConfig } from '../../support/full-config.mts';

type Route = { matchers?: string[]; receiver: string; continue?: boolean; repeat_interval?: string; routes?: Route[] };
type Alertmanager = { route: { receiver: string; routes: Route[] }; receivers: Array<{ name: string; webhook_configs?: Array<Record<string, unknown>> }> };

const STATUS = { url: `https://status.example.com${STATUS_ALERTMANAGER_PATH}`, token: { secret: 'STATUS_ALERTMANAGER_TOKEN' } };
const amOf = (files: Record<string, string>): Alertmanager => parse(files[ALERTMANAGER_FILE] as string) as Alertmanager;

const apps: App[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.shutdown();
});

describe('statusReceiverOf', () => {
  it('builds the webhook URL from appUrl and takes the secrets key of the token', () => {
    expect(statusReceiverOf({ appUrl: 'https://status.example.com/', alertmanager: { token: { secret: 'STATUS_ALERTMANAGER_TOKEN', driver: 'infisical' } } })).toEqual(STATUS);
  });

  it.each([[undefined], [{ appUrl: 'https://status.example.com' }], [{ alertmanager: { token: { secret: 'T' } } }]])('gives no receiver without appUrl and a token (%#)', (opsStatus) => {
    expect(statusReceiverOf(opsStatus)).toBeUndefined();
  });
});

describe('renderStack with the status app', () => {
  it('adds the receiver status with the webhook URL, a bearer token file and send_resolved', () => {
    const stack = renderStack(fullConfig(), { status: STATUS });
    const receiver = amOf(stack.files).receivers.find((r) => r.name === 'status');
    expect(receiver?.webhook_configs).toEqual([
      { url: STATUS.url, http_config: { authorization: { type: 'Bearer', credentials_file: '/run/secrets/mon_status_alertmanager_token' } }, max_alerts: 0, send_resolved: true },
    ]);
    expect(stack.secrets.find((s) => s.secret === 'STATUS_ALERTMANAGER_TOKEN')).toMatchObject({ env: 'MON_STATUS_ALERTMANAGER_TOKEN', file: 'mon_status_alertmanager_token' });
  });

  it('sends Watchdog to the status app, every alert to it with continue, and keeps the configured routes', () => {
    const am = amOf(renderStack(fullConfig(), { status: STATUS }).files);
    const plain = amOf(renderStack(fullConfig()).files);
    const [watchdog, all, rest] = am.route.routes;
    expect(watchdog).toMatchObject({ matchers: ['alertname="Watchdog"'], receiver: 'status', repeat_interval: '5m' });
    expect(all).toEqual({ receiver: 'status', continue: true });
    expect(rest).toEqual({ receiver: plain.route.receiver, routes: plain.route.routes.slice(1) });
    expect(am.route.routes).toHaveLength(3);
  });

  it('refuses a configured receiver named status', () => {
    const cfg = fullConfig();
    cfg.alertmanager?.receivers?.push({ name: 'status', webhook: { url: 'https://hooks.example.com/x' } });
    expect(() => renderStack(cfg, { status: STATUS })).toThrow(/receivers names status/);
  });

  it('renders the status receiver when the project config sets opsStatus with appUrl and a token', async () => {
    const app = createApp({
      providers: [monitoringProvider],
      config: { monitoring: {}, opsStatus: { appUrl: 'https://status.example.com', alertmanager: { token: { secret: 'STATUS_ALERTMANAGER_TOKEN' } } } },
      logger: jsonLogger({ write: () => undefined }),
    });
    apps.push(app);
    await app.boot();
    expect(amOf(app.get(MONITORING).render().files).receivers.map((r) => r.name)).toEqual(['status', 'blackhole']);
  });
});
