// The LLM translation run. The work list of a target locale is each source key that
// the locale is missing, whose source text drifted since the manifest, or whose text is not valid
// ICU. A translator turns each batch into text. Each answer must parse as ICU and must use the same
// placeholders as the source; a rejected answer is reported and never written.
import { IntlMessageFormat } from 'intl-messageformat';
import { type CatalogSet, readCatalogs, readManifest, writeCatalog, writeManifest } from './files.mts';
import { driftedKeys, flattenNamespaces, sourceHashes } from './hashes.mts';
import { type Catalog, messageSyntaxError, splitKey } from './messages.mts';

/** One message to translate: its key and its source text. */
export interface TranslateEntry {
  key: string;
  source: string;
}

/** One batch for the translator. `language` is the English name of the target locale. */
export interface TranslateRequest {
  sourceLocale: string;
  locale: string;
  language: string;
  entries: TranslateEntry[];
}

/** Translates one batch. It returns the text per key; a key it leaves out is rejected. */
export type Translator = (req: TranslateRequest) => Promise<Array<{ key: string; text: string }>>;

export interface TranslateOptions {
  /** The catalog folder `<dir>/<locale>/<namespace>.json`. */
  dir: string;
  sourceLocale: string;
  /** The target locales. The source locale is left out. */
  locales: string[];
  translate: Translator;
  /** The English name of a locale, for the prompt. The tag when not given. */
  languageOf?: (locale: string) => string | undefined;
  /** The drift manifest. Default `<dir>/i18n.hashes.json`. */
  manifestFile?: string;
  /** Compute and translate, but write no file. */
  dryRun?: boolean;
  /** Messages per translator call. Default 40. */
  batch?: number;
  /**
   * Write the manifest of the current source when every target locale is current after the run.
   * Default true. Set it false when `locales` is a subset of the project locales.
   */
  updateManifest?: boolean;
}

export interface TranslateReport {
  sourceLocale: string;
  /** Per target locale: the keys of the work list, sorted. */
  work: Record<string, string[]>;
  /** Per target locale: the accepted text per key. */
  translated: Record<string, Record<string, string>>;
  /** Answers that failed a check, or keys that the translator left out. */
  rejected: Array<{ locale: string; key: string; reason: string }>;
  /** The catalog files written (none on a dry run). */
  written: string[];
  /** True when the run wrote the manifest. */
  manifestWritten: boolean;
}

const DEFAULT_BATCH = 40;

/** The element types of the ICU parser that carry no argument name: literal (0) and `#` (7). */
const NO_NAME = new Set([0, 7]);

interface AstNode {
  type: number;
  value?: string;
  options?: Record<string, { value: AstNode[] }>;
  children?: AstNode[];
}

/**
 * The placeholders of an ICU message: `{name}` for each argument (plain, number, date, time,
 * select, plural) and `<tag>` for each rich-text tag. Throws on a message that does not parse.
 */
export function placeholdersOf(message: string, locale = 'en'): string[] {
  const out = new Set<string>();
  const walk = (nodes: AstNode[]): void => {
    for (const node of nodes) {
      if (node.children !== undefined) {
        out.add(`<${node.value ?? ''}>`);
        walk(node.children);
        continue;
      }
      if (!NO_NAME.has(node.type) && node.value !== undefined) out.add(`{${node.value}}`);
      for (const option of Object.values(node.options ?? {})) walk(option.value);
    }
  };
  walk(new IntlMessageFormat(message, locale).getAst() as unknown as AstNode[]);
  return [...out].sort();
}

/** Why a translation is refused, or undefined when it passes: ICU syntax, then the placeholders. */
export function translationError(locale: string, source: string, text: string): string | undefined {
  if (text.trim() === '' && source.trim() !== '') return 'the translation is empty';
  const syntax = messageSyntaxError(locale, text);
  if (syntax !== undefined) return `not valid ICU: ${syntax}`;
  const want = placeholdersOf(source).join(', ');
  const got = placeholdersOf(text, locale).join(', ');
  return want === got ? undefined : `placeholders differ: the source has [${want}], the translation has [${got}]`;
}

/**
 * The work list per target locale: source keys that the locale is missing, keys whose source drifted
 * since the manifest, and keys whose locale text is not valid ICU. Without a manifest, no key counts
 * as drifted, so a first run never replaces a translation that exists.
 */
export function translationWork(catalogs: CatalogSet, options: { sourceLocale: string; locales: string[]; manifest: Record<string, string> | undefined }): Record<string, string[]> {
  const sourceNs = catalogs[options.sourceLocale] ?? {};
  // A source message that is not valid ICU cannot be checked against; `lw i18n check` reports it.
  const source = [...flattenNamespaces(sourceNs)].filter(([, text]) => messageSyntaxError(options.sourceLocale, text) === undefined).map(([key]) => key);
  const drifted = new Set(options.manifest === undefined ? [] : driftedKeys(options.manifest, sourceHashes(sourceNs)));
  const work: Record<string, string[]> = {};
  for (const locale of options.locales.filter((l) => l !== options.sourceLocale).sort()) {
    const have = flattenNamespaces(catalogs[locale] ?? {});
    work[locale] = source
      .filter((key) => {
        const own = have.get(key);
        return drifted.has(key) || own === undefined || messageSyntaxError(locale, own) !== undefined;
      })
      .sort();
  }
  return work;
}

/** Sets `path` (dotted) in a nested catalog. */
function setPath(catalog: Catalog, path: string, text: string): void {
  const parts = path.split('.');
  let node = catalog;
  for (const part of parts.slice(0, -1)) {
    const next = node[part];
    if (typeof next !== 'object' || next === null) node[part] = {};
    node = node[part] as Catalog;
  }
  node[parts.at(-1) as string] = text;
}

/** A copy of `target` with its keys in the order of `source`; keys the source lacks come last. */
function orderLike(source: Catalog, target: Catalog): Catalog {
  const out: Catalog = {};
  for (const [key, value] of Object.entries(source)) {
    if (!(key in target)) continue;
    const own = target[key] as string | Catalog;
    out[key] = typeof value === 'object' && typeof own === 'object' ? orderLike(value, own) : own;
  }
  for (const [key, value] of Object.entries(target)) if (!(key in out)) out[key] = value;
  return out;
}

/** The namespaces of `locale` with the accepted texts set, in the key order of the source. */
function applyTexts(sourceNs: Record<string, Catalog>, own: Record<string, Catalog>, texts: Record<string, string>): Record<string, Catalog> {
  const changed: Record<string, Catalog> = {};
  for (const [key, text] of Object.entries(texts)) {
    const { namespace, path } = splitKey(key);
    changed[namespace] ??= structuredClone(own[namespace] ?? {});
    setPath(changed[namespace], path, text);
  }
  const out: Record<string, Catalog> = {};
  for (const [namespace, catalog] of Object.entries(changed)) out[namespace] = orderLike(sourceNs[namespace] ?? {}, catalog);
  return out;
}

/** Runs the translation over the catalog folder. See the file comment for the rules. */
export async function translateCatalogs(options: TranslateOptions): Promise<TranslateReport> {
  const { dir, sourceLocale, translate } = options;
  const { join } = await import('node:path');
  const manifestFile = options.manifestFile ?? join(dir, 'i18n.hashes.json');
  const catalogs = await readCatalogs(dir);
  const manifest = await readManifest(manifestFile);
  const work = translationWork(catalogs, { sourceLocale, locales: options.locales, manifest });
  const source = flattenNamespaces(catalogs[sourceLocale] ?? {});
  const batch = options.batch ?? DEFAULT_BATCH;
  const report: TranslateReport = { sourceLocale, work, translated: {}, rejected: [], written: [], manifestWritten: false };

  for (const [locale, keys] of Object.entries(work)) {
    const accepted: Record<string, string> = {};
    for (let at = 0; at < keys.length; at += batch) {
      const entries = keys.slice(at, at + batch).map((key) => ({ key, source: source.get(key) as string }));
      const answer = await translate({ sourceLocale, locale, language: options.languageOf?.(locale) ?? locale, entries });
      const byKey = new Map(answer.map((a) => [a.key, a.text]));
      for (const { key, source: text } of entries) {
        const got = byKey.get(key);
        const reason = got === undefined ? 'the answer has no text for this key' : translationError(locale, text, got);
        if (reason === undefined) accepted[key] = got as string;
        else report.rejected.push({ locale, key, reason });
      }
    }
    report.translated[locale] = accepted;
    if (options.dryRun || Object.keys(accepted).length === 0) continue;
    for (const [namespace, catalog] of Object.entries(applyTexts(catalogs[sourceLocale] ?? {}, catalogs[locale] ?? {}, accepted))) {
      report.written.push(await writeCatalog(dir, locale, namespace, catalog));
    }
  }

  // Only an existing manifest moves: without one, `lw i18n hashes` says when translations are current.
  if (!options.dryRun && manifest !== undefined && (options.updateManifest ?? true) && report.rejected.length === 0) {
    const current = sourceHashes(catalogs[sourceLocale] ?? {});
    if (JSON.stringify(current) !== JSON.stringify(manifest)) {
      await writeManifest(manifestFile, current);
      report.manifestWritten = true;
    }
  }
  return report;
}
