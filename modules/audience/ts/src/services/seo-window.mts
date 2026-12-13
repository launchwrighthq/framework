// The day windows of the search console import and the facts that every search console driver
// shares: the error of a missing report and the host of a site address.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { SEARCH_CONSOLE_AREA, type SearchConsoleReport, type SearchConsoleWindow } from '../drivers/search-console/contract.mts';

const DAY_MS = 86_400_000;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The UTC day `YYYY-MM-DD` of `at`. */
export function utcDay(at: Date): string {
  return at.toISOString().slice(0, 10);
}

/** The window of the last `days` UTC days, today included. */
export function lastDays(now: Date, days: number): SearchConsoleWindow {
  return { from: utcDay(new Date(now.getTime() - (days - 1) * DAY_MS)), to: utcDay(now) };
}

/** Every day of `window`, oldest first. */
export function windowDays(window: SearchConsoleWindow): string[] {
  const out: string[] = [];
  for (let at = Date.parse(`${window.from}T00:00:00Z`); at <= Date.parse(`${window.to}T00:00:00Z`); at += DAY_MS) out.push(utcDay(new Date(at)));
  return out;
}

/** True when `day` is a `YYYY-MM-DD` inside `window`. */
export function inWindow(day: string, window: SearchConsoleWindow): boolean {
  return DAY.test(day) && day >= window.from && day <= window.to;
}

/** `audience.search-console.unsupported`: the driver has no `report`. */
export function unsupportedReport(driver: string, report: SearchConsoleReport): LaunchwrightError {
  return new LaunchwrightError(`${SEARCH_CONSOLE_AREA}.unsupported`, `${driver}: the engine has no ${report} report`, { context: { driver, report } });
}

/**
 * The host name of a site address, lower case and without `www.`: `sc-domain:example.com`,
 * `https://www.example.com/` and the Yandex host id `https:example.com:443` all give `example.com`.
 */
export function siteHost(address: string): string {
  const text = address.trim().toLowerCase();
  const domain = /^sc-domain:(.+)$/.exec(text)?.[1];
  const hostId = /^https?:([^/:]+):\d+$/.exec(text)?.[1];
  const host = domain ?? hostId ?? (URL.canParse(text) ? new URL(text).hostname : text.replace(/\/.*$/, ''));
  return host.replace(/^www\./, '');
}
