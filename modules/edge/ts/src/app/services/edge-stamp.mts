// The stamp of the edge app. An edge runtime has no process environment, so
// `lw edge build` writes the stamp of the build into the bundle, in a module that runs before the
// app module. Each answer of the edge app carries its release in `x-lw-release`.
import { devStamp, LaunchwrightError, type Stamp, stampConfig } from '@launchwrighthq/kernel';

/** The `Symbol.for` key of the global slot that holds the bundle stamp. */
export const EDGE_STAMP_KEY = 'launchwright.edge.stamp';

/** The stamp that the build wrote into the bundle, or `devStamp()` outside a built bundle. Throws `edge.stamp.invalid`. */
export function edgeStamp(): Stamp {
  const raw = (globalThis as Record<symbol, unknown>)[Symbol.for(EDGE_STAMP_KEY)];
  if (raw === undefined) return devStamp();
  const parsed = stampConfig.safeParse(raw);
  if (!parsed.success) {
    throw new LaunchwrightError('edge.stamp.invalid', `The bundle stamp of the edge app is invalid: ${parsed.error.message}`, { cause: parsed.error });
  }
  return parsed.data;
}

/** The source of the module that writes `stamp` into the global slot. `lw edge build` puts it first in the bundle. */
export function stampModuleSource(stamp: Stamp): string {
  return `globalThis[Symbol.for(${JSON.stringify(EDGE_STAMP_KEY)})] = Object.freeze(${JSON.stringify(stamp)});\n`;
}
