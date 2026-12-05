// Catalog files on disk: `<dir>/<locale>/<namespace>.json`. `node:fs` and `@launchwrighthq/kernel/fs`
// are imported on first use, so a runtime without a file system can import this package and use its
// own loader.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { Catalog, NamespaceLoader } from './messages.mts';

/** All catalogs of a project: locale to namespace to catalog. */
export type CatalogSet = Record<string, Record<string, Catalog>>;

/** The text of `path`, or undefined when it does not exist. A failed read throws `code` with the kernel error as the cause. */
async function readText(path: string, code: string): Promise<string | undefined> {
  const { readTextOrNull } = await import('@launchwrighthq/kernel/fs');
  try {
    return (await readTextOrNull(path)) ?? undefined;
  } catch (cause) {
    throw new LaunchwrightError(code, `cannot read ${path}`, { cause, context: { path } });
  }
}

async function readCatalogFile(path: string): Promise<Catalog | undefined> {
  const text = await readText(path, 'i18n.catalog.read');
  if (text === undefined) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (cause) {
    throw new LaunchwrightError('i18n.catalog.json', `${path} is not valid JSON`, { cause, context: { path } });
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new LaunchwrightError('i18n.catalog.shape', `${path} must hold a JSON object`, { context: { path } });
  }
  return parsed as Catalog;
}

/** A loader that reads `<dir>/<locale>/<namespace>.json`. A missing file loads as undefined. */
export function fileLoader(dir: string): NamespaceLoader {
  return async (locale, namespace) => {
    const { join } = await import('node:path');
    return readCatalogFile(join(dir, locale, `${namespace}.json`));
  };
}

/** Reads every `<dir>/<locale>/<namespace>.json`. Throws `i18n.catalog.dir` when `dir` does not exist. */
export async function readCatalogs(dir: string): Promise<CatalogSet> {
  const { readdir } = await import('node:fs/promises');
  const { join } = await import('node:path');
  let locales: string[];
  try {
    locales = (await readdir(dir, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch (error) {
    throw new LaunchwrightError('i18n.catalog.dir', `cannot read the catalog folder ${dir}`, { cause: error, context: { dir } });
  }
  const out: CatalogSet = {};
  for (const locale of locales.sort()) {
    const files = (await readdir(join(dir, locale))).filter((f) => f.endsWith('.json')).sort();
    const namespaces: Record<string, Catalog> = {};
    for (const file of files) {
      const catalog = await readCatalogFile(join(dir, locale, file));
      if (catalog) namespaces[file.slice(0, -'.json'.length)] = catalog;
    }
    out[locale] = namespaces;
  }
  return out;
}

/** Writes `<dir>/<locale>/<namespace>.json` with two-space indent and a final newline. Returns the path. */
export async function writeCatalog(dir: string, locale: string, namespace: string, catalog: Catalog): Promise<string> {
  const { mkdir, writeFile } = await import('node:fs/promises');
  const { join } = await import('node:path');
  const path = join(dir, locale, `${namespace}.json`);
  try {
    await mkdir(join(dir, locale), { recursive: true });
    await writeFile(path, `${JSON.stringify(catalog, null, 2)}\n`);
  } catch (cause) {
    throw new LaunchwrightError('i18n.catalog.write', `cannot write ${path}`, { cause, context: { path } });
  }
  return path;
}

/** Reads the drift manifest. A missing file gives undefined. */
export async function readManifest(path: string): Promise<Record<string, string> | undefined> {
  const text = await readText(path, 'i18n.manifest.read');
  if (text === undefined) return undefined;
  try {
    return JSON.parse(text) as Record<string, string>;
  } catch (cause) {
    throw new LaunchwrightError('i18n.manifest.json', `${path} is not valid JSON`, { cause, context: { path } });
  }
}

/** Writes the drift manifest with two-space indent and a final newline. */
export async function writeManifest(path: string, manifest: Record<string, string>): Promise<void> {
  const { writeFile } = await import('node:fs/promises');
  try {
    await writeFile(path, `${JSON.stringify(manifest, null, 2)}\n`);
  } catch (cause) {
    throw new LaunchwrightError('i18n.manifest.write', `cannot write ${path}`, { cause, context: { path } });
  }
}
