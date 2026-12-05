// The blind rule of the answer kit. Each person sees the variants of an item in an order that a
// seed of the slug, the person and the item fixes. `key.json` keeps the order that each person saw,
// and the `unblind` marker that `lw lab unblind` writes shows the results before the last answer.
import { createHash } from 'node:crypto';
import { rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type Clock, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { pathKind, readTextOrNull } from '@launchwrighthq/kernel/fs';

/** `key.json`: person, then item, then the variant ids in the order the person saw them. */
export type BlindKey = Record<string, Record<string, string[]>>;

export const KEY_FILE = 'key.json';
export const UNBLIND_FILE = 'unblind';

/** The seed of one person and one item: the first 32 bits of a sha256. */
export function seedOf(slug: string, person: string, item: string): number {
  return createHash('sha256').update(`${slug}/${person}/${item}`).digest().readUInt32BE(0);
}

/** A copy of `items` in the order of a Fisher-Yates shuffle driven by a mulberry32 stream. */
export function shuffled<T>(items: readonly T[], seed: number): T[] {
  let state = seed >>> 0;
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

/** The `key.json` of the experiment folder `dir`, or an empty key. */
export async function readKey(dir: string): Promise<BlindKey> {
  const text = await readTextOrNull(join(dir, KEY_FILE));
  if (text === null) return {};
  try {
    return JSON.parse(text) as BlindKey;
  } catch (cause) {
    throw new LaunchwrightError('lab.blind.key', `${join(dir, KEY_FILE)} is not JSON. Delete it: the seed orders give it again.`, { cause });
  }
}

/** The order that `person` sees for `item`: the one in `key`, else the seeded shuffle of `variants`. */
export function blindOrder(key: BlindKey, slug: string, person: string, item: string, variants: readonly string[]): string[] {
  const kept = key[person]?.[item];
  if (kept !== undefined && kept.length === variants.length && kept.every((id) => variants.includes(id))) return kept;
  return shuffled(variants, seedOf(slug, person, item));
}

/** The blind side name of a position in an order: `A` for 0, `B` for 1, and so on. */
export function sideName(index: number): string {
  return String.fromCharCode(65 + index);
}

/** The variant id that the side letter `side` shows in `order`, or undefined for any other value. */
export function sideVariant(order: readonly string[], side: string): string | undefined {
  return /^[A-Z]$/.test(side) ? order[side.charCodeAt(0) - 65] : undefined;
}

/** The side letter that shows `variant` in `order`, or undefined when the order lacks it. */
export function variantSide(order: readonly string[], variant: string): string | undefined {
  const index = order.indexOf(variant);
  return index === -1 ? undefined : sideName(index);
}

/** Writes the orders of `person` into `key.json` when they differ from the kept ones. */
export async function recordOrders(dir: string, person: string, orders: Record<string, string[]>): Promise<void> {
  const key = await readKey(dir);
  const mine = key[person] ?? {};
  const changed = Object.entries(orders).some(([item, order]) => JSON.stringify(mine[item]) !== JSON.stringify(order));
  if (!changed) return;
  key[person] = { ...mine, ...orders };
  const path = join(dir, KEY_FILE);
  await writeFile(`${path}.tmp`, `${JSON.stringify(key, null, 2)}\n`);
  await rename(`${path}.tmp`, path);
}

/** True when `lw lab unblind` ran for the experiment folder `dir`. */
export async function isUnblinded(dir: string): Promise<boolean> {
  return (await pathKind(join(dir, UNBLIND_FILE))) === 'file';
}

/** Writes `lab/<slug>/unblind` with the time: the results of a blind question show to everyone. */
export async function unblind(root: string, slug: string, clock: Clock = systemClock): Promise<void> {
  const dir = join(root, 'lab', slug);
  try {
    await writeFile(join(dir, UNBLIND_FILE), `${clock.date().toISOString()}\n`);
  } catch (cause) {
    throw new LaunchwrightError('lab.blind.unblind', `Cannot write the unblind marker of ${slug}. Check that lab/${slug}/ exists.`, { cause, context: { slug } });
  }
}
