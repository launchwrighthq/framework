// `--scale` of a run: the copy count of a surface, an app or a module for one run. It
// wins over `count`, and `projectSurfaces` makes the copies.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { MAX_REPLICAS } from '../config.mts';

/** Parses `api.worker=3,mail=2` into a copy count per name. Throws `dev.replicas.option`. */
export function parseScale(text: string | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  if (!text) return out;
  for (const item of text.split(',')) {
    const match = /^([A-Za-z0-9][A-Za-z0-9_.-]*)=([0-9]{1,3})$/.exec(item.trim());
    const count = match ? Number(match[2]) : 0;
    if (!match || count < 1 || count > MAX_REPLICAS) {
      throw new LaunchwrightError('dev.replicas.option', `--scale item "${item}" is not <surface>=<n> with n from 1 to ${MAX_REPLICAS}.`, { context: { item } });
    }
    out[match[1]!] = count;
  }
  return out;
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** True when `name` stands for `surface`: the surface, an app or module (`<name>.*`), or copies (`<name>-<i>`). */
export function standsFor(name: string, surface: string): boolean {
  return surface === name || surface.startsWith(`${name}.`) || new RegExp(`^${escape(name)}-[0-9]+$`).test(surface);
}
