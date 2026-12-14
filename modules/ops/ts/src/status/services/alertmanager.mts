// The Alertmanager `webhook` receiver of the status app: each alert of a notification becomes one
// status event. The always-firing `Watchdog` alert is a receipt only.
import { sha256 } from '@launchwrighthq/kernel/fs';
import { z } from '@launchwrighthq/kernel';
import type { Severity, StatusEvent } from './event.mts';

/** The alert that always fires. Its receipts prove that the monitoring stack reaches the app. */
export const WATCHDOG_ALERT = 'Watchdog';
/** The longest event key. A longer key keeps the alert name and a hash of the labels. */
const KEY_MAX = 300;

const alertSchema = z.object({
  status: z.enum(['firing', 'resolved']),
  labels: z.record(z.string(), z.string()),
  annotations: z.record(z.string(), z.string()).default({}),
  generatorURL: z.string().optional(),
});

/** The body of an Alertmanager webhook notification, version 4. Unknown fields pass. */
export const alertmanagerBodySchema = z.object({
  version: z.string(),
  status: z.enum(['firing', 'resolved']),
  alerts: z.array(alertSchema),
});
export type AlertmanagerBody = z.infer<typeof alertmanagerBodySchema>;
type Alert = AlertmanagerBody['alerts'][number];

/** `alertmanager.<alertname>` and the other labels in name order, as `{name=value,...}`. */
export function alertKey(labels: Record<string, string>): string {
  const name = labels.alertname ?? 'unnamed';
  const rest = Object.entries(labels)
    .filter(([k]) => k !== 'alertname')
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join(',');
  const key = rest === '' ? `alertmanager.${name}` : `alertmanager.${name}{${rest}}`;
  if (key.length <= KEY_MAX) return key;
  const hash = sha256(rest).slice(0, 16);
  return `alertmanager.${name.slice(0, KEY_MAX - 32)}{${hash}}`;
}

/** `critical` and `warning` stay; every other `severity` label is `info`. */
export function alertSeverity(labels: Record<string, string>): Severity {
  const s = labels.severity;
  return s === 'critical' || s === 'warning' ? s : 'info';
}

const isHttpUrl = (url: string | undefined): url is string => url !== undefined && URL.canParse(url) && /^https?:$/.test(new URL(url).protocol);

/** The event of one alert. */
export function alertmanagerEvent(alert: Alert): StatusEvent {
  const { labels, annotations } = alert;
  const description = annotations.description?.trim() ?? '';
  return {
    source: 'alertmanager',
    key: alertKey(labels),
    severity: alertSeverity(labels),
    state: alert.status,
    title: annotations.summary?.trim() || (labels.alertname ?? 'alert'),
    ...(description === '' ? {} : { body: description }),
    labels,
    ...(isHttpUrl(alert.generatorURL) ? { link: alert.generatorURL } : {}),
  };
}

/** The events of one notification, and the count of firing `Watchdog` alerts in it. No `Watchdog` alert is an event. */
export function alertmanagerEvents(body: AlertmanagerBody): { events: StatusEvent[]; watchdogs: number } {
  const watchdogs = body.alerts.filter((a) => a.labels.alertname === WATCHDOG_ALERT && a.status === 'firing').length;
  const events = body.alerts.filter((a) => a.labels.alertname !== WATCHDOG_ALERT).map(alertmanagerEvent);
  return { events, watchdogs };
}
