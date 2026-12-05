import { LaunchwrightError } from '@launchwrighthq/kernel';
import { chainLinks, DIRECT, type ProxyConfig, type TaskConfig } from '../config.mts';

/** The route of one task. `chain` is empty for the chain `direct`. */
export interface TaskRoute {
  task: string;
  chain: string[];
  required: boolean;
  maxPerExit?: number;
  /** The task country, else `defaultCountry`. */
  country?: string;
  strictCountry: boolean;
}

/** The route of `task`: its entry, else `fallback`. Throws `proxy.task.unrouted` with neither. */
export function taskRoute(cfg: ProxyConfig, task: string): TaskRoute {
  const entry: TaskConfig | undefined = Object.hasOwn(cfg.tasks, task)
    ? cfg.tasks[task]
    : cfg.fallback !== undefined
      ? { chain: cfg.fallback, required: true, strictCountry: false }
      : undefined;
  if (entry === undefined) {
    throw new LaunchwrightError('proxy.task.unrouted', `Proxy task "${task}" has no entry in proxy.tasks, and proxy.fallback is not set`, {
      context: { task },
    });
  }
  const links = chainLinks(entry.chain);
  const country = entry.country ?? cfg.defaultCountry;
  return {
    task,
    chain: links[0] === DIRECT ? [] : links,
    required: entry.required,
    ...(entry.maxPerExit !== undefined ? { maxPerExit: entry.maxPerExit } : {}),
    ...(country !== undefined ? { country } : {}),
    strictCountry: entry.strictCountry,
  };
}
