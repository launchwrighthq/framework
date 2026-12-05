import type { ZodType } from 'zod';

/** The key of a config object that passes through as it is, for a section that feeds a provider body. */
export const EXTRA_KEY = 'extra';

interface Def {
  type: string;
  shape?: Record<string, ZodType>;
  catchall?: ZodType;
  innerType?: ZodType;
  in?: ZodType;
  out?: ZodType;
  options?: readonly ZodType[];
  left?: ZodType;
  right?: ZodType;
  element?: ZodType;
  valueType?: ZodType;
  getter?: () => ZodType;
}

const WRAPPERS = new Set(['optional', 'nullable', 'default', 'prefault', 'nonoptional', 'catch', 'readonly']);

function defOf(schema: ZodType): Def {
  return (schema as unknown as { _zod: { def: Def } })._zod.def;
}

/** The schemas that one schema stands for: a wrapper, a pipe, a union or a lazy schema opens up. */
function members(schema: ZodType): ZodType[] {
  const def = defOf(schema);
  if (WRAPPERS.has(def.type) && def.innerType) return members(def.innerType);
  if (def.type === 'pipe') return [...members(def.in as ZodType), ...members(def.out as ZodType)];
  if (def.type === 'union') return (def.options ?? []).flatMap(members);
  if (def.type === 'intersection') return [...members(def.left as ZodType), ...members(def.right as ZodType)];
  if (def.type === 'lazy' && def.getter) return members(def.getter());
  return [schema];
}

/** The schemas one step down `segment` from `schema`: a key of an object, a record value or an array item. */
function child(schema: ZodType, segment: PropertyKey): ZodType[] {
  return members(schema).flatMap((m) => {
    const def = defOf(m);
    if (def.type === 'object') {
      const own = def.shape?.[String(segment)];
      return own ? [own] : def.catchall ? [def.catchall] : [];
    }
    if (def.type === 'record' && def.valueType) return [def.valueType];
    if (def.type === 'array' && def.element) return [def.element];
    return [];
  });
}

/** The keys that the object schemas at `path` of `schema` declare, in declaration order. */
export function knownKeys(schema: ZodType, path: readonly PropertyKey[]): string[] {
  let level = [schema];
  for (const segment of path) level = level.flatMap((s) => child(s, segment));
  const keys = level.flatMap(members).flatMap((m) => {
    const def = defOf(m);
    return def.type === 'object' ? Object.keys(def.shape ?? {}) : [];
  });
  return [...new Set(keys)];
}

/** The edit distance of two strings: the fewest single-character inserts, deletes and changes. */
export function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min((prev[j] ?? 0) + 1, (row[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = row;
  }
  return prev[b.length] ?? 0;
}

/** The known key nearest to `key` by edit distance, case ignored. The first one wins a tie. */
export function closestKey(key: string, known: readonly string[]): string | undefined {
  let best: string | undefined;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const candidate of known) {
    const d = editDistance(key.toLowerCase(), candidate.toLowerCase());
    if (d < bestDistance) [best, bestDistance] = [candidate, d];
  }
  return best;
}

/** True for a catchall that refuses every key, which is what a strict object has. */
function refusesExtra(catchall: ZodType | undefined): boolean {
  return catchall !== undefined && defOf(catchall).type === 'never';
}

/**
 * The paths below `schema` of each object that drops or keeps a key it does not declare, so an
 * unknown key there passes with no error. The `extra` key is open by design and is not walked. A
 * path segment `*` stands for a record key or an array item.
 */
export function openObjects(schema: ZodType, path: readonly string[] = [], seen = new Set<ZodType>()): string[] {
  if (seen.has(schema)) return [];
  seen.add(schema);
  return members(schema).flatMap((m) => {
    const def = defOf(m);
    if (def.type === 'array' && def.element) return openObjects(def.element, [...path, '*'], seen);
    if (def.type === 'record' && def.valueType) return openObjects(def.valueType, [...path, '*'], seen);
    if (def.type !== 'object') return [];
    const own = refusesExtra(def.catchall) ? [] : [path.join('.') || '(section)'];
    const below = Object.entries(def.shape ?? {}).flatMap(([key, value]) => (key === EXTRA_KEY ? [] : openObjects(value, [...path, key], seen)));
    return [...own, ...below];
  });
}
