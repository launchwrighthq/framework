import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { MonitoringConfig, ReceiverConfig } from '../config.mts';
import type { SecretBook } from './secrets.mts';
import { STATUS_RECEIVER, type StatusReceiver, WATCHDOG_REPEAT } from './status-receiver.mts';
import { publicUrl } from './units.mts';
import { yamlFile } from './yaml.mts';

/** The path of the Alertmanager config, relative to the stack folder. */
export const ALERTMANAGER_FILE = 'alertmanager/alertmanager.yml';
/** Where compose mounts a secret file in a container. */
export const SECRETS_MOUNT = '/run/secrets';
/** The receiver that gets the always-firing `Watchdog` alert and sends it nowhere. */
export const BLACKHOLE = 'blackhole';

function receiverOf(r: ReceiverConfig, book: SecretBook): Record<string, unknown> {
  const out: Record<string, unknown> = { name: r.name };
  if (r.telegram) {
    const t = r.telegram;
    out.telegram_configs = [
      {
        bot_token_file: `${SECRETS_MOUNT}/${book.file(t.botToken, `alertmanager receiver ${r.name}: telegram bot token`)}`,
        chat_id: t.chatId,
        ...(t.messageThreadId !== undefined ? { message_thread_id: t.messageThreadId } : {}),
        parse_mode: 'HTML',
        send_resolved: t.sendResolved,
      },
    ];
  }
  if (r.email) {
    const e = r.email;
    out.email_configs = [
      {
        to: e.to.join(', '),
        from: e.from,
        smarthost: e.smarthost,
        ...(e.username !== undefined ? { auth_username: e.username } : {}),
        ...(e.password !== undefined ? { auth_password_file: `${SECRETS_MOUNT}/${book.file(e.password, `alertmanager receiver ${r.name}: smtp password`)}` } : {}),
        require_tls: e.requireTls,
        send_resolved: e.sendResolved,
      },
    ];
  }
  if (r.webhook) {
    const w = r.webhook;
    out.webhook_configs = [
      {
        ...(typeof w.url === 'string' ? { url: w.url } : { url_file: `${SECRETS_MOUNT}/${book.file(w.url, `alertmanager receiver ${r.name}: webhook url`)}` }),
        max_alerts: w.maxAlerts,
        send_resolved: w.sendResolved,
      },
    ];
  }
  return out;
}

/** The receiver of the status app: a webhook with every alert, resolved ones too, and the bearer token from a compose secret file. */
function statusReceiverBlock(r: StatusReceiver, book: SecretBook): Record<string, unknown> {
  const file = book.file(r.token, `alertmanager receiver ${STATUS_RECEIVER}: status app bearer token`);
  return {
    name: STATUS_RECEIVER,
    webhook_configs: [{ url: r.url, http_config: { authorization: { type: 'Bearer', credentials_file: `${SECRETS_MOUNT}/${file}` } }, max_alerts: 0, send_resolved: true }],
  };
}

/**
 * The route list under the root. Without the status app: `Watchdog` goes nowhere, then the
 * configured routes. With it: `Watchdog` goes to the status app alone and again every 5 minutes,
 * every alert goes to the status app with `continue`, and one more route holds the configured
 * routes with the default receiver, so they route as they would without the status app.
 */
function routeList(configured: Array<Record<string, unknown>>, fallback: string, status: StatusReceiver | undefined): Array<Record<string, unknown>> {
  if (status === undefined) return [{ matchers: ['alertname="Watchdog"'], receiver: BLACKHOLE }, ...configured];
  return [
    { matchers: ['alertname="Watchdog"'], receiver: STATUS_RECEIVER, group_wait: '0s', group_interval: '1m', repeat_interval: WATCHDOG_REPEAT },
    { receiver: STATUS_RECEIVER, continue: true },
    { receiver: fallback, ...(configured.length === 0 ? {} : { routes: configured }) },
  ];
}

/**
 * The Alertmanager config. The route tree sends `Watchdog` nowhere, then the configured routes,
 * then the default receiver. With `status`, the status app gets `Watchdog` and every alert first
 * (see routeList). A critical alert inhibits a warning of the same name and service, and
 * `TargetDown` inhibits every warning of the same job. Each credential is a `*_file` field that
 * names a compose secret, so the file holds no value.
 */
export function renderAlertmanager(cfg: MonitoringConfig, book: SecretBook, status?: StatusReceiver): string {
  const am = cfg.alertmanager;
  if (status !== undefined && am.receivers.some((r) => r.name === STATUS_RECEIVER)) {
    throw new LaunchwrightError('monitoring.config.invalid', `monitoring.alertmanager.receivers names ${STATUS_RECEIVER}, which the status app receiver takes; use another name`, {
      context: { key: 'monitoring.alertmanager.receivers' },
    });
  }
  const receivers = [...am.receivers.map((r) => receiverOf(r, book)), ...(status === undefined ? [] : [statusReceiverBlock(status, book)])];
  const fallback = am.defaultReceiver ?? am.receivers[0]?.name ?? BLACKHOLE;
  const configured = am.routes.map((r) => ({
    matchers: r.matchers,
    receiver: r.receiver,
    ...(r.continue ? { continue: true } : {}),
    ...(r.repeatInterval !== undefined ? { repeat_interval: r.repeatInterval } : {}),
  }));
  const routes = routeList(configured, fallback, status);
  const doc = {
    route: {
      receiver: fallback,
      group_by: am.groupBy,
      group_wait: am.groupWait,
      group_interval: am.groupInterval,
      repeat_interval: am.repeatInterval,
      routes,
    },
    inhibit_rules: [
      { source_matchers: ['severity="critical"'], target_matchers: ['severity="warning"'], equal: ['alertname', 'service'] },
      { source_matchers: ['alertname="TargetDown"'], target_matchers: ['severity="warning"'], equal: ['job'] },
    ],
    receivers: [...receivers, { name: BLACKHOLE }],
  };
  const header = [
    'Alertmanager config. Generated by lw monitoring render. Do not edit: change monitoring.alertmanager.',
    `Links in a message open ${publicUrl(cfg, 'alertmanager')}.`,
    ...(status !== undefined ? [`The receiver ${STATUS_RECEIVER} is the status app of opsStatus.appUrl.`] : []),
    ...(am.receivers.length === 0 && status === undefined ? ['No receiver is configured, so every alert goes to the blackhole receiver.'] : []),
  ];
  return yamlFile(header, doc);
}
