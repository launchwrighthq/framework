// The managers of the three driver kinds: session (`telegram.sessions`), rate gate
// (`telegram.rateGate`) and token vault (`telegram.vault`). A project adds a driver with
// `extend(name, factory)`.
import { CACHE } from '@launchwrighthq/cache';
import { DB } from '@launchwrighthq/db';
import { CLOCK, type Container, type DriverFactory, Manager, type ManagerConfig } from '@launchwrighthq/kernel';
import { SEALED_BOX, SECRETS } from '@launchwrighthq/secrets';
import { ConfigTokenVault } from '../bots/drivers/vault/config.mts';
import type { TokenVault } from '../bots/drivers/vault/contract.mts';
import { FakeTokenVault } from '../bots/drivers/vault/fake.mts';
import { SealedTokenVault } from '../bots/drivers/vault/sealed.mts';
import { SecretsTokenVault } from '../bots/drivers/vault/secrets.mts';
import { CacheRateGate } from '../drivers/rate-gate/cache.mts';
import type { RateGate } from '../drivers/rate-gate/contract.mts';
import { DbRateGate } from '../drivers/rate-gate/db.mts';
import { FakeRateGate } from '../drivers/rate-gate/fake.mts';
import { MemoryRateGate } from '../drivers/rate-gate/memory.mts';
import { CacheSessionStore } from '../drivers/session/cache.mts';
import type { SessionStore } from '../drivers/session/contract.mts';
import { DbSessionStore } from '../drivers/session/db.mts';
import { FakeSessionStore } from '../drivers/session/fake.mts';
import { MemorySessionStore } from '../drivers/session/memory.mts';
import type { StateStore } from '../drivers/state/contract.mts';
import { DbStateStore } from '../drivers/state/db.mts';
import { FakeStateStore } from '../drivers/state/fake.mts';
import { MemoryStateStore } from '../drivers/state/memory.mts';
import { RedisStateStore } from '../drivers/state/redis.mts';

/**
 * The manager config of a store that replicas share: its `default`, else `db` when the `db`
 * provider is bound, else `memory`. A deployed env refuses `memory` at boot.
 */
export function sharedSet(set: { default?: string | undefined; drivers: ManagerConfig['drivers'] }, c: Container): ManagerConfig {
  return { default: set.default ?? (c.has(DB) ? 'db' : 'memory'), drivers: set.drivers };
}

export class SessionManager extends Manager<SessionStore> {
  protected readonly kind = 'telegram.sessions';
  protected readonly drivers: Record<string, DriverFactory<SessionStore>> = {
    memory: (cfg) => new MemorySessionStore(cfg),
    cache: (cfg, c) => new CacheSessionStore(cfg, () => c.get(CACHE)),
    db: (cfg, c) => new DbSessionStore(cfg, () => c.get(DB), { now: () => c.get(CLOCK).date() }),
    fake: (cfg) => new FakeSessionStore(cfg),
  };
}

export class StateManager extends Manager<StateStore> {
  protected readonly kind = 'telegram.state';
  protected readonly drivers: Record<string, DriverFactory<StateStore>> = {
    memory: (cfg) => new MemoryStateStore(cfg),
    db: (cfg, c) => new DbStateStore(cfg, () => c.get(DB), { now: () => c.get(CLOCK).date() }),
    redis: (cfg, c) => new RedisStateStore(cfg, () => c.get(CACHE)),
    fake: (cfg) => new FakeStateStore(cfg),
  };
}

export class RateGateManager extends Manager<RateGate> {
  protected readonly kind = 'telegram.rateGate';
  protected readonly drivers: Record<string, DriverFactory<RateGate>> = {
    memory: (cfg) => new MemoryRateGate(cfg),
    cache: (cfg, c) => new CacheRateGate(cfg, () => c.get(CACHE)),
    db: (cfg, c) => new DbRateGate(cfg, () => c.get(DB), { now: () => c.get(CLOCK).now() }),
    fake: (cfg) => new FakeRateGate(cfg),
  };
}

export class VaultManager extends Manager<TokenVault> {
  protected readonly kind = 'telegram.vault';
  protected readonly drivers: Record<string, DriverFactory<TokenVault>>;

  /** `tokens`: the tokens of config bots, by bot name, for the `config` driver. */
  constructor(config: ManagerConfig, container: Container, tokens: Readonly<Record<string, string | undefined>>) {
    super(config, container);
    this.drivers = {
      config: () => new ConfigTokenVault(tokens),
      secrets: (cfg, c) => new SecretsTokenVault(cfg, () => c.get(SECRETS)),
      sealed: (_cfg, c) => new SealedTokenVault(() => c.get(DB), () => c.get(SEALED_BOX), c.get(CLOCK)),
      fake: () => new FakeTokenVault(),
    };
  }
}
