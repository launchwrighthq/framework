// Joins schema keys with README meanings: exact rows, section prefix, placeholders, record inner keys, parent rows.
import { camel } from '@launchwrighthq/kernel/text';

export interface SchemaKey {
  path: string;
  type: string;
  default: string | null;
  required: boolean;
}

export type ConfigRow = SchemaKey & { meaning: string };

const isPlaceholder = (segment: string): boolean => /^<[^>]+>$/.test(segment);

function segmentsMatch(readme: string[], schema: string[]): boolean {
  return readme.every((segment, i) => isPlaceholder(segment) || segment === schema[i]);
}

/**
 * The README writes a key with its section prefix: `aiMedia.default` for module `ai-media`. An
 * extension module `<section>-<key>` owns key `<key>` of another section, so `qa-intake` writes
 * `qa.intake.default`.
 */
function dropSectionPrefix(module: string, path: string, keys: SchemaKey[]): string {
  for (const section of [camel(module), module.split('-').join('.')]) {
    const hasTop = keys.some((key) => key.path.split('.')[0] === section.split('.')[0]);
    if (!hasTop && path.startsWith(`${section}.`)) return path.slice(section.length + 1);
  }
  return path;
}

function placeholderKeys(segs: string[], keys: SchemaKey[]): SchemaKey[] {
  if (!segs.some(isPlaceholder)) return [];
  return keys.filter((key) => {
    const schema = key.path.split('.');
    return schema.length === segs.length && segmentsMatch(segs, schema);
  });
}

function isInnerOfRecord(segs: string[], keys: SchemaKey[]): boolean {
  return keys.some((key) => {
    const schema = key.path.split('.');
    return schema[schema.length - 1] === '<name>' && segs.length > schema.length
      && segmentsMatch(segs.slice(0, schema.length - 1), schema.slice(0, -1));
  });
}

function childKeys(segs: string[], keys: SchemaKey[]): SchemaKey[] {
  return keys.filter((key) => {
    const schema = key.path.split('.');
    return schema.length > segs.length && segs.every((segment, i) => segment === schema[i]);
  });
}

interface Meaning {
  written: string;
  path: string;
  meaning: string;
}

export function joinConfig(
  module: string,
  keys: SchemaKey[],
  meanings: Map<string, string>,
): { rows: ConfigRow[]; errors: string[] } {
  const known = new Set(keys.map((key) => key.path));
  const entries: Meaning[] = [...meanings].map(([written, meaning]) => ({
    written,
    path: dropSectionPrefix(module, written, keys),
    meaning,
  }));
  const exact = new Map(entries.filter((e) => known.has(e.path)).map((e) => [e.path, e.meaning]));
  const viaPlaceholder = new Map<string, string>();
  const viaParent = new Map<string, string>();
  const extra: ConfigRow[] = [];
  const lacking: string[] = [];
  for (const entry of entries.filter((e) => !known.has(e.path))) {
    const segs = entry.path.split('.');
    const matched = placeholderKeys(segs, keys);
    for (const key of matched) if (!exact.has(key.path) && !viaPlaceholder.has(key.path)) viaPlaceholder.set(key.path, entry.meaning);
    if (matched.length > 0) continue;
    if (isInnerOfRecord(segs, keys)) {
      extra.push({ path: entry.written, type: '', default: '', required: false, meaning: entry.meaning });
      continue;
    }
    const children = childKeys(segs, keys);
    for (const key of children) if (!viaParent.has(key.path)) viaParent.set(key.path, entry.meaning);
    if (children.length === 0) lacking.push(`${module}: README.md names \`${entry.written}\`, which the config schema lacks`);
  }
  const rows: ConfigRow[] = [];
  const missing: string[] = [];
  for (const key of keys) {
    const meaning = exact.get(key.path) ?? viaPlaceholder.get(key.path) ?? viaParent.get(key.path);
    if (meaning === undefined) missing.push(`${module}: config key \`${key.path}\` has no meaning row in README.md`);
    else rows.push({ ...key, meaning });
  }
  return { rows: [...rows, ...extra], errors: [...missing, ...lacking] };
}
