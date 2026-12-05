// Translation drift: a fingerprint of every source (English) leaf, so a later run re-translates
// only the keys whose English changed. The manifest `i18n.hashes.json` is committed beside the
// catalogs, so a diff on it is the work list. FNV-1a is for change detection, not a signature.
import { type Catalog, flattenCatalog } from './messages.mts';

/** FNV-1a, 32 bit, over UTF-16 code units, as eight lower-case hex digits. Python gives the same. */
export function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/** The leaves of every namespace, as `namespace.path` to text. */
export function flattenNamespaces(namespaces: Record<string, Catalog>): Map<string, string> {
  const out = new Map<string, string>();
  for (const [namespace, catalog] of Object.entries(namespaces)) flattenCatalog(catalog, namespace, out);
  return out;
}

/** The manifest: every source leaf `namespace.path` to its fingerprint, sorted by key. */
export function sourceHashes(namespaces: Record<string, Catalog>): Record<string, string> {
  const flat = flattenNamespaces(namespaces);
  const out: Record<string, string> = {};
  for (const key of [...flat.keys()].sort()) out[key] = fnv1a(flat.get(key) ?? '');
  return out;
}

/** The keys whose source text changed since the manifest, added and removed keys included. Sorted. */
export function driftedKeys(manifest: Record<string, string>, current: Record<string, string>): string[] {
  const keys = new Set([...Object.keys(manifest), ...Object.keys(current)]);
  return [...keys].filter((key) => manifest[key] !== current[key]).sort();
}

/** The source keys that a locale has no text for. Sorted. */
export function missingKeys(source: Record<string, Catalog>, target: Record<string, Catalog>): string[] {
  const have = flattenNamespaces(target);
  return [...flattenNamespaces(source).keys()].filter((key) => !have.has(key)).sort();
}
