// The events of the config module.
import { defineEvent } from '@launchwrighthq/kernel';

/** One accepted `set` or `reset`, as the `config.changed` event carries it. */
export interface ConfigChangedPayload {
  key: string;
  /** `global`, `environment`, `tenant`, `machine` or a custom scope of the `config` section. */
  scope: string;
  /** The environment name, the tenant id, the machine id or the custom scope id. Empty for `global`. */
  scopeId: string;
  /** True for a `reset`: the row of the scope is gone. */
  reset: boolean;
  /** The stored JSON value after a `set`. Absent after a `reset`. */
  value?: unknown;
  /** True when the key is a feature flag. */
  flag: boolean;
  actor: string;
  reason: string;
}

/**
 * Written through the queue outbox in the transaction of every `set` and `reset`, when the `queue`
 * module is installed. The tenant of the event is the scope id of a tenant row when it is a UUID,
 * else null.
 * Listen with `app.events.on(configChanged, handler)`: the relay delivers it after the commit.
 */
export const configChanged = defineEvent<ConfigChangedPayload>('config.changed');
