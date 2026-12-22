// A config table of the fleet planner: a plain object read from TOML or the project config.

export type Table = Record<string, unknown>;

export function isTable(value: unknown): value is Table {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// The entries of `value` that are tables. Another value gives no entry.
export function tables(value: unknown): Record<string, Table> {
  return isTable(value) ? (Object.fromEntries(Object.entries(value).filter(([, v]) => isTable(v))) as Record<string, Table>) : {};
}
