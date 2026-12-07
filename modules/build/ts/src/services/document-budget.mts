/**
 * What the first document may cost, checked on the built output.
 *
 * A browser fetches the entry script and every `modulepreload` before it runs anything, so those
 * bytes are the render path for every route. A route view that stops being lazy, or a heavy SDK
 * that a shell import pulls in, adds a chunk to the document and nothing else fails. This plugin
 * fails `vite build` instead.
 */
import { readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { Plugin } from 'vite';
import { isBrowserEnvironment, outputDir } from './output.mts';
import { PARTYTOWN_DIR } from './partytown.mts';

export type Compression = 'brotli' | 'gzip';

export interface DocumentBudgetOptions {
  /** The cap on the compressed bytes of the entry scripts and module preloads, in KiB (1024 bytes). Default 375. */
  scriptKbBrotli?: number;
  /** The most `<link rel="modulepreload">` tags. Default 5. */
  maxPreloads?: number;
  /** The most `<link rel="stylesheet">` tags. Default 2. */
  maxStylesheets?: number;
  /**
   * Chunks that must not be in the document. A string is a chunk name: it matches `<name>.js` and
   * `<name>-<hash>.js`. A RegExp is tested against the `src` or `href` as written in the document.
   */
  forbiddenChunks?: ReadonlyArray<string | RegExp>;
  /** Text that no document script may hold, for example the name of an SDK that must stay lazy. */
  forbiddenStrings?: readonly string[];
  /** The document to check, relative to the output folder. Default `index.html`. */
  document?: string;
  /** How the script bytes are weighed. Default `brotli`; `scriptKbBrotli` is then a gzip cap. */
  compression?: Compression;
  /**
   * Refuse a build that is not a production build. Default true: with `NODE_ENV=test` (vitest
   * sets it, and a child `vite build` inherits it) every library keeps its development branch,
   * and the bytes are not the bytes that ship.
   */
  requireProduction?: boolean;
}

export const DEFAULT_BUDGET = {
  scriptKbBrotli: 375,
  maxPreloads: 5,
  maxStylesheets: 2,
} as const;

/** The tags of one document that cost a fetch before first paint. */
export interface DocumentTags {
  /** `src` of each `<script src>`. */
  scripts: string[];
  /** `href` of each `<link rel="modulepreload">`. */
  preloads: string[];
  /** `href` of each `<link rel="stylesheet">`. */
  stylesheets: string[];
}

export interface DocumentMeasure extends DocumentTags {
  /** Compressed bytes of every local script and preload. */
  scriptBytes: number;
  /** Scripts and preloads on another origin. They are listed, not weighed. */
  external: string[];
}

const COMPRESS: Record<Compression, (bytes: Buffer) => Buffer> = { brotli: brotliCompressSync, gzip: gzipSync };
const TAG = /<(script|link)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
const ATTR = /([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+)))?/g;

function attributes(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of text.matchAll(ATTR)) {
    const name = m[1];
    if (name !== undefined) out.set(name.toLowerCase(), m[2] ?? m[3] ?? m[4] ?? '');
  }
  return out;
}

/** Reads the script, preload and stylesheet tags. Attribute order and quote style do not matter. */
export function readDocumentTags(html: string): DocumentTags {
  const tags: DocumentTags = { scripts: [], preloads: [], stylesheets: [] };
  for (const m of html.matchAll(TAG)) {
    const attrs = attributes(m[2] ?? '');
    if (m[1]?.toLowerCase() === 'script') {
      const src = attrs.get('src');
      if (src) tags.scripts.push(src);
      continue;
    }
    const rel = (attrs.get('rel') ?? '').toLowerCase().split(/\s+/);
    const href = attrs.get('href');
    if (!href) continue;
    if (rel.includes('modulepreload')) tags.preloads.push(href);
    else if (rel.includes('stylesheet')) tags.stylesheets.push(href);
  }
  return tags;
}

/**
 * The path of `href` relative to the output folder, or null for a URL on another origin.
 * `base` is the resolved Vite `base`; `document` is the path of the document in the output folder.
 */
export function assetPath(href: string, base: string, document: string): string | null {
  const url = href.replace(/[?#].*$/, '');
  const absolute = /^(?:[a-z][a-z0-9+.-]*:)?\/\//i;
  if (absolute.test(base) && url.startsWith(base)) return url.slice(base.length);
  if (absolute.test(url)) return null;
  if (base.startsWith('/') && url.startsWith(base)) return url.slice(base.length);
  if (url.startsWith('/')) return url.slice(1);
  return join(dirname(document), url);
}

/**
 * Counts and weighs one document. `read` returns the bytes of a path relative to the output folder.
 * A script under `~partytown/` is listed and not weighed: the GA4 worker loader starts it after
 * the page is idle, so it is not on the render path.
 */
export function measureDocument(
  html: string,
  read: (path: string) => Buffer,
  opts: { base: string; document: string; compression: Compression },
): DocumentMeasure {
  const tags = readDocumentTags(html);
  const external: string[] = [];
  let scriptBytes = 0;
  for (const href of new Set([...tags.scripts, ...tags.preloads])) {
    const path = assetPath(href, opts.base, opts.document);
    if (path === null) external.push(href);
    else if (!path.startsWith(`${PARTYTOWN_DIR}/`)) scriptBytes += COMPRESS[opts.compression](read(path)).length;
  }
  return { ...tags, scriptBytes, external };
}

function chunkMatches(href: string, chunk: string | RegExp): boolean {
  if (typeof chunk !== 'string') return new RegExp(chunk.source, chunk.flags.replace('g', '')).test(href);
  const file = basename(href.replace(/[?#].*$/, ''));
  return file === `${chunk}.js` || (file.startsWith(`${chunk}-`) && file.endsWith('.js'));
}

const kib = (bytes: number): string => `${(bytes / 1024).toFixed(1)} KiB`;

/** Every bound the measure breaks, so one build reports all of them. */
export function overBudget(m: DocumentMeasure, opts: DocumentBudgetOptions, read: (href: string) => Buffer | null): string[] {
  const capKb = opts.scriptKbBrotli ?? DEFAULT_BUDGET.scriptKbBrotli;
  const maxPreloads = opts.maxPreloads ?? DEFAULT_BUDGET.maxPreloads;
  const maxStylesheets = opts.maxStylesheets ?? DEFAULT_BUDGET.maxStylesheets;
  const compression = opts.compression ?? 'brotli';
  const out: string[] = [];
  if (m.preloads.length > maxPreloads) out.push(`${m.preloads.length} modulepreload links, budget ${maxPreloads}`);
  if (m.stylesheets.length > maxStylesheets) out.push(`${m.stylesheets.length} stylesheets, budget ${maxStylesheets}`);
  if (m.scriptBytes > capKb * 1024) {
    out.push(`${kib(m.scriptBytes)} (${m.scriptBytes} bytes) of ${compression} script, budget ${capKb} KiB`);
  }
  const hrefs = [...new Set([...m.scripts, ...m.preloads])];
  for (const href of hrefs) {
    for (const chunk of opts.forbiddenChunks ?? []) {
      if (chunkMatches(href, chunk)) out.push(`${href} is a forbidden chunk (${String(chunk)})`);
    }
  }
  for (const href of hrefs) {
    const bytes = read(href);
    if (bytes === null) continue;
    const text = bytes.toString('latin1');
    for (const s of opts.forbiddenStrings ?? []) if (text.includes(s)) out.push(`${href} holds the forbidden string "${s}"`);
  }
  return out;
}

/**
 * Fails `vite build` when the document is over budget. The message names every breach and the
 * measured numbers. The plugin runs in browser environments only, last in `writeBundle`, where
 * every script is final.
 */
export function documentBudget(opts: DocumentBudgetOptions = {}): Plugin {
  const document = opts.document ?? 'index.html';
  const compression = opts.compression ?? 'brotli';
  return {
    name: `lw-build:document-budget:${document}`,
    apply: 'build',
    applyToEnvironment: (env) => isBrowserEnvironment(env.name, env.config.consumer),
    writeBundle: {
      order: 'post',
      sequential: true,
      handler(out, bundle) {
        const config = this.environment.config;
        if ((opts.requireProduction ?? true) && !config.isProduction) {
          throw new LaunchwrightError(
            'build.budget.mode',
            `the document budget checks the production document, and this build is not one (mode "${config.mode}"). ` +
              'Build with NODE_ENV=production, or pass requireProduction: false.',
          );
        }
        if (!(document in bundle)) {
          throw new LaunchwrightError(
            'build.budget.document',
            `the document budget checks ${document}, and this build wrote no such file. Set the "document" option.`,
            { context: { document, files: Object.keys(bundle).filter((f) => f.endsWith('.html')) } },
          );
        }
        const dir = outputDir(config.root, out, config.build.outDir);
        const readPath = (path: string): Buffer => {
          try {
            return readFileSync(join(dir, path));
          } catch (cause) {
            throw new LaunchwrightError('build.budget.asset', `${document} names ${path}, and the build output cannot be read there`, { cause });
          }
        };
        const html = readFileSync(join(dir, document), 'utf8');
        const measure = measureDocument(html, readPath, { base: config.base, document, compression });
        const breaches = overBudget(measure, opts, (href) => {
          const path = assetPath(href, config.base, document);
          return path === null ? null : readPath(path);
        });
        if (breaches.length === 0) return;
        throw new LaunchwrightError(
          'build.budget.exceeded',
          `${document} is over budget:\n  ${breaches.join('\n  ')}\n` +
            `  measured: ${measure.preloads.length} preloads, ${measure.stylesheets.length} stylesheets, ` +
            `${kib(measure.scriptBytes)} ${compression} over ${new Set([...measure.scripts, ...measure.preloads]).size - measure.external.length} scripts` +
            (measure.external.length > 0 ? `, ${measure.external.length} external scripts not weighed` : ''),
          { context: { document, breaches, measure } },
        );
      },
    },
  };
}
