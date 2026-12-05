// The document budget per page of an SSR build. A page's first document is the built template with
// the page's stylesheets and module preloads in the head, as the renderer writes it, and no data.
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { Manifest } from 'vite';
import { assetPath, type DocumentBudgetOptions, type DocumentMeasure, measureDocument, overBudget, readDocumentTags } from './document-budget.mts';

/** The document of the template in the Vite manifest. */
const TEMPLATE_KEY = 'index.html';

export interface PageBudget {
  page: string;
  /** The page file: its key in the Vite manifest. */
  file: string;
  measure: DocumentMeasure;
  /** Every bound the document breaks. Empty when the page is in budget. */
  breaches: string[];
}

/** The output files and the stylesheets of manifest chunk `key` and of every chunk it imports. */
function chunkGraph(manifest: Manifest, key: string): { files: string[]; css: string[] } {
  const files: string[] = [];
  const css: string[] = [];
  const seen = new Set<string>();
  const walk = (k: string): void => {
    if (seen.has(k)) return;
    seen.add(k);
    const chunk = manifest[k];
    if (chunk === undefined) return;
    files.push(chunk.file);
    css.push(...(chunk.css ?? []));
    for (const i of chunk.imports ?? []) walk(i);
  };
  walk(key);
  return { files, css };
}

/** The document of page file `file`: `template` with the page's stylesheets and preloads that it lacks. */
export function pageDocument(template: string, manifest: Manifest, file: string, base: string): string {
  if (manifest[file] === undefined) {
    throw new LaunchwrightError('build.budget.page', `The Vite manifest has no chunk for the page file ${file}.`, { context: { file } });
  }
  const tags = readDocumentTags(template);
  const has = new Set([...tags.scripts, ...tags.preloads, ...tags.stylesheets]);
  const { files, css } = chunkGraph(manifest, file);
  const links = [
    ...[...new Set(css)].map((f) => `${base}${f}`).filter((href) => !has.has(href)).map((href) => `<link rel="stylesheet" href="${href}">`),
    ...[...new Set(files)].map((f) => `${base}${f}`).filter((href) => !has.has(href)).map((href) => `<link rel="modulepreload" href="${href}">`),
  ].join('');
  if (template.includes('<!--ssr-head-->')) return template.replace('<!--ssr-head-->', links);
  return template.replace('</head>', `${links}</head>`);
}

async function readText(path: string): Promise<string> {
  try {
    return await readFile(path, 'utf8');
  } catch (cause) {
    throw new LaunchwrightError('build.budget.read', `The page budget cannot read ${path}.`, { cause, context: { path } });
  }
}

export interface BudgetPagesOptions {
  /** The absolute client folder of the build. */
  dir: string;
  /** The resolved Vite `base`. */
  base: string;
  /** The page files by page name. */
  pageFiles: Readonly<Record<string, string>>;
  budget: DocumentBudgetOptions;
}

/** Measures the document of each page against the budget. The template is `index.html` of the client folder. */
export async function budgetPages(opts: BudgetPagesOptions): Promise<PageBudget[]> {
  const template = await readText(join(opts.dir, TEMPLATE_KEY));
  const manifestFile = join(opts.dir, '.vite', 'manifest.json');
  let manifest: Manifest;
  try {
    manifest = JSON.parse(await readText(manifestFile)) as Manifest;
  } catch (cause) {
    if (cause instanceof LaunchwrightError) throw cause;
    throw new LaunchwrightError('build.budget.manifest', `${manifestFile} is not JSON.`, { cause, context: { file: manifestFile } });
  }
  const compression = opts.budget.compression ?? 'brotli';
  const cache = new Map<string, Buffer>();
  const read = (path: string): Buffer => {
    const found = cache.get(path);
    if (found !== undefined) return found;
    let bytes: Buffer;
    try {
      bytes = readFileSync(join(opts.dir, path));
    } catch (cause) {
      throw new LaunchwrightError('build.budget.asset', `A page document names ${path}, and the build output cannot be read there.`, { cause, context: { path } });
    }
    cache.set(path, bytes);
    return bytes;
  };
  return Object.entries(opts.pageFiles).map(([page, file]) => {
    const html = pageDocument(template, manifest, file, opts.base);
    const measure = measureDocument(html, read, { base: opts.base, document: TEMPLATE_KEY, compression });
    const breaches = overBudget(measure, opts.budget, (href) => {
      const path = assetPath(href, opts.base, TEMPLATE_KEY);
      return path === null ? null : read(path);
    });
    return { page, file, measure, breaches };
  });
}
