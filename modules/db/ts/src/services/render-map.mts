// The table map of the query that a Db with `renameBy: 'identity'` builds or renders now. Drizzle
// builds and renders a query in one synchronous call, so the map holds for that call only and no
// other request or replica reads it. The slot sits on globalThis under `Symbol.for`, so two copies
// of this package share it, as they share `LW_TABLE`.
import type { TableMap } from './names.mts';

const SLOT = Symbol.for('launchwright.db.renderMap');
const slot = globalThis as { [SLOT]?: TableMap | undefined };

/** Runs `fn` with `map` as the render map, then restores the render map from before. */
export function renderWith<T>(map: TableMap, fn: () => T): T {
  const before = slot[SLOT];
  slot[SLOT] = map;
  try {
    return fn();
  } finally {
    slot[SLOT] = before;
  }
}

/** The name of a framework table in the current render: its name under the render map, else `fallback`. */
export function renderName(module: string, key: string, fallback: string): string {
  return slot[SLOT]?.[module]?.[key] ?? fallback;
}
