import { type Container, type DriverFactory, Manager, type ManagerConfig } from '@launchwrighthq/kernel';
import type { HttpConfig } from '../config.mts';
import type { ForwardAuthDriver } from '../drivers/forward-auth/contract.mts';
import { FakeForwardAuth } from '../drivers/forward-auth/fake.mts';
import { HmacForwardAuth } from '../drivers/forward-auth/hmac.mts';

/**
 * The forward auth drivers (driver kind `http.forward-auth`). Config `http.forward.auth` names the
 * default, and `http.forward.drivers` holds the config of each. A project adds a driver with `extend()`.
 */
export class ForwardAuthManager extends Manager<ForwardAuthDriver> {
  protected readonly kind = 'http.forward-auth';
  protected readonly drivers: Record<string, DriverFactory<ForwardAuthDriver>> = {
    hmac: (cfg) => new HmacForwardAuth(cfg),
    fake: () => new FakeForwardAuth(),
  };
}

/** The manager config of section `http.forward`: the `hmac` driver gets `key`. */
export function forwardAuthConfig(forward: HttpConfig['forward']): ManagerConfig {
  const hmac = { ...(forward.key !== undefined ? { key: forward.key } : {}), ...forward.drivers['hmac'] };
  return { default: forward.auth, drivers: { ...forward.drivers, hmac } };
}

/** A forward auth manager of section `http.forward` in the container `c`. */
export function forwardAuthManager(forward: HttpConfig['forward'], c: Container): ForwardAuthManager {
  return new ForwardAuthManager(forwardAuthConfig(forward), c);
}
