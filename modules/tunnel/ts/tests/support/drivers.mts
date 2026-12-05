import type { TunnelDriver } from '../../src/index.mts';

const opened: TunnelDriver[] = [];

/** Keeps `driver` so that `closeDrivers` closes its tunnels after the test. */
export function closing<D extends TunnelDriver>(driver: D): D {
  opened.push(driver);
  return driver;
}

/** Closes every tunnel of each driver that `closing` kept. Use it as `afterEach(closeDrivers)`. */
export async function closeDrivers(): Promise<void> {
  await Promise.all(opened.splice(0).map((d) => d.closeAll()));
}
