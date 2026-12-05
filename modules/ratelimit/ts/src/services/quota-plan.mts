// The windows of a quota reserve: each item, its parent chain, the limit of each quota and the
// boot checks of `ratelimit.quotas`.
import { BootError, LaunchwrightError } from '@launchwrighthq/kernel';
import type { QuotaConfig } from '../config.mts';
import type { SettingsReader } from './limiter.mts';
import type { QuotaLine } from './quota-sql.mts';

/** One hold of a reserve. */
export interface QuotaItem {
  /** The quota name of `ratelimit.quotas`. */
  readonly policy: string;
  readonly subject: string;
  /** A positive integer. Default 1. */
  readonly cost?: number;
  /** The IANA time zone of the subject's day. Default `UTC`. */
  readonly tz?: string;
  /** The values of the `{name}` parts of a limit key, for example `{ format: 'pdf' }`. */
  readonly vars?: Readonly<Record<string, string>>;
  /** The subject of a parent quota, by quota name. Default: the item's `subject`. */
  readonly parentSubjects?: Readonly<Record<string, string>>;
}

/** A window of the plan with the hold time of its quota. */
export interface PlannedLine extends QuotaLine {
  readonly holdSeconds: number;
}

/** The quota `name`. Throws `ratelimit.quota.unknown`. */
export function quotaOf(quotas: Readonly<Record<string, QuotaConfig>>, name: string): QuotaConfig {
  const q = quotas[name];
  if (q === undefined) throw new LaunchwrightError('ratelimit.quota.unknown', `No quota "${name}". Add it to ratelimit.quotas.`, { context: { quota: name } });
  return q;
}

/** The key of a `{ config }` limit with each `{name}` part filled from `vars`. Throws `ratelimit.quota.vars`. */
export function limitKey(template: string, vars: Readonly<Record<string, string>>, quota: string): string {
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (_m, name: string) => {
    const value = vars[name];
    if (value === undefined) {
      throw new LaunchwrightError('ratelimit.quota.vars', `Quota "${quota}" needs var "${name}" for its limit key "${template}".`, { context: { quota, var: name } });
    }
    return value;
  });
}

/** The limit of quota `name`: the number, or the value of its config key. Throws `ratelimit.quota.limit`. */
export function limitOf(name: string, q: QuotaConfig, vars: Readonly<Record<string, string>>, settings: SettingsReader | undefined): number {
  if (typeof q.limit === 'number') return q.limit;
  const key = limitKey(q.limit.config, vars, name);
  const value = settings?.(key);
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new LaunchwrightError('ratelimit.quota.limit', `Quota "${name}" reads its limit from config key "${key}", which holds no number of 0 or more.`, {
      context: { quota: name, key },
    });
  }
  return Math.floor(value);
}

/** Checks the time zone `tz`. Throws `ratelimit.quota.tz`. */
export function checkTz(tz: string): string {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz;
  } catch (cause) {
    throw new LaunchwrightError('ratelimit.quota.tz', `"${tz}" is not an IANA time zone.`, { cause, context: { tz } });
  }
}

function costOf(item: QuotaItem): number {
  const cost = item.cost ?? 1;
  if (!Number.isSafeInteger(cost) || cost < 1) throw new LaunchwrightError('ratelimit.cost', `A quota hold costs a positive integer, not ${String(cost)}.`);
  return cost;
}

/**
 * The windows of `items`: each quota and its parents, with the costs of one window summed. Two
 * items on one quota and subject must name one time zone (`ratelimit.quota.tz`).
 */
export function planLines(quotas: Readonly<Record<string, QuotaConfig>>, items: readonly QuotaItem[], settings: SettingsReader | undefined): PlannedLine[] {
  const byKey = new Map<string, PlannedLine>();
  for (const item of items) {
    const cost = costOf(item);
    const tz = checkTz(item.tz ?? 'UTC');
    const vars = item.vars ?? {};
    const chain = new Set<string>();
    for (let name: string | undefined = item.policy; name !== undefined; ) {
      if (chain.has(name)) throw new LaunchwrightError('ratelimit.quota.loop', `The parents of quota "${item.policy}" loop through "${name}".`, { context: { quota: item.policy } });
      chain.add(name);
      const q = quotaOf(quotas, name);
      const subject = name === item.policy ? item.subject : (item.parentSubjects?.[name] ?? item.subject);
      const key = JSON.stringify([name, subject]);
      const seen = byKey.get(key);
      if (seen !== undefined && seen.tz !== tz) {
        throw new LaunchwrightError('ratelimit.quota.tz', `One reserve names two time zones for quota "${name}" and one subject.`, { context: { quota: name } });
      }
      const limit = seen?.limit ?? limitOf(name, q, vars, settings);
      byKey.set(key, { policy: name, subject, tz, cost: (seen?.cost ?? 0) + cost, limit, holdSeconds: q.holdSeconds });
      name = q.parent;
    }
  }
  return [...byKey.values()];
}

function bootError(key: string, problem: string, envFile: string): BootError {
  return new BootError('ratelimit.boot', `Boot failed in module "ratelimit": key "${key}" ${problem}. Check ${envFile}.`, { context: { module: 'ratelimit', key, envFile } });
}

/**
 * Checks at boot that each `parent` names a quota, that no parent chain loops, and that a quota
 * with a `{ config }` limit has a reader of dynamic config. Throws `BootError` that names the key.
 */
export function checkQuotas(quotas: Readonly<Record<string, QuotaConfig>>, hasSettings: boolean, envFile: string): void {
  for (const [name, q] of Object.entries(quotas)) {
    const key = `ratelimit.quotas.${name}`;
    if (typeof q.limit !== 'number' && !hasSettings) throw bootError(`${key}.limit`, 'needs the config module, which is not installed or not bound', envFile);
    const seen = new Set([name]);
    for (let parent = q.parent; parent !== undefined; parent = quotas[parent]?.parent) {
      if (quotas[parent] === undefined) throw bootError(`${key}.parent`, `names quota "${parent}", which is not in ratelimit.quotas`, envFile);
      if (seen.has(parent)) throw bootError(`${key}.parent`, `makes a loop through quota "${parent}"`, envFile);
      seen.add(parent);
    }
  }
}
