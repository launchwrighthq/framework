// Planted source of the driver-name-maps guard: the factory map of a Manager, a name map, and a
// map with a key that is no driver name.
export class StoreManager {
  protected readonly drivers = { alpha: () => 'a', beta: () => 'b' };
}

export const STORE_URLS: Record<string, string> = {
  alpha: 'url',
  // A comment between two keys.
  'beta': 'dbUrl',
};

export const PORTS = { alpha: 1, redis: 2 };
