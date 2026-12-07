// The transport of each GA4 event: `via` of `analytics.ga4.events.<name>`, else of the definition,
// else the default of the mode. GA4 has no event id dedupe, so each event has one transport.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { Ga4Config } from '../ga4/config.mts';
import { type Ga4Event, type Ga4Registry, ga4Registry, type Ga4Via } from '../ga4/services/catalogue.mts';

type RoutingConfig = Pick<Ga4Config, 'mode' | 'events'>;

/** The `via` that the config or the definition sets, or undefined when neither sets one. */
export function explicitVia(cfg: RoutingConfig, name: string, def?: Ga4Event): Ga4Via | undefined {
  return cfg.events[name]?.via ?? def?.via;
}

/** The transport of an event: the explicit `via`, else `server` in `server` mode and `client` in the other modes. */
export function resolveVia(cfg: RoutingConfig, name: string, def?: Ga4Event): Ga4Via {
  return explicitVia(cfg, name, def) ?? (cfg.mode === 'server' ? 'server' : 'client');
}

/**
 * Throws `analytics.ga4.via` in `client` mode when a definition or an `events` entry routes an
 * event to the server, which that mode has no transport for. The message names each event.
 */
export function checkGa4Routing(cfg: RoutingConfig, registry: Ga4Registry = ga4Registry): void {
  if (cfg.mode !== 'client') return;
  const names = new Set(Object.keys(cfg.events));
  for (const def of registry.list()) names.add(def.name);
  const server = [...names].filter((name) => explicitVia(cfg, name, registry.get(name)) === 'server').sort();
  if (server.length === 0) return;
  throw new LaunchwrightError(
    'analytics.ga4.via',
    `analytics.ga4.mode is "client", which has no server transport, but events ${server.map((n) => `"${n}"`).join(', ')} have via "server". Set mode "hybrid" or "server", or remove the server via.`,
    { context: { mode: cfg.mode, events: server } },
  );
}
