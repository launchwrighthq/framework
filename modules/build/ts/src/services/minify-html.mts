/**
 * HTML squeeze for the built documents and SVG files.
 *
 * Vite minifies JS and CSS. It has no HTML option, so the documents, their inline scripts and
 * the public SVG files pass through with every comment and every indent. This plugin closes that
 * gap. The string functions are exported, so a test can call each one alone.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { minifySync, type Plugin } from 'vite';
import { filesUnder, isBrowserEnvironment, outputDir } from './output.mts';

/**
 * Text that a later stage substitutes: the SSR server, the edge or the deploy.
 *
 * - `<!--ssr-outlet-->`, `<!--app-html-->` and the other `ssr-*` and `app-*` comments.
 * - `%NAME%` placeholders.
 * - `/*__NAME__*\/` comments inside an inline script.
 *
 * A comment that holds a marker stays. A script or JSON body that holds a marker stays exactly as
 * written: a minifier deletes `/*__X__*\/` and refuses `%X%`, and the substitution then fails
 * without a sign.
 */
export const DEFAULT_MARKERS: readonly RegExp[] = [
  /<!--\s*(?:ssr|app)-[A-Za-z0-9-]+\s*-->/g,
  /%[A-Za-z_][A-Za-z0-9_]*%/g,
  /\/\*__[A-Za-z0-9_]+__\*\//g,
];

export interface SqueezeOptions {
  /** More markers to keep. A string matches literally. They add to `DEFAULT_MARKERS`. */
  markers?: ReadonlyArray<string | RegExp>;
}

export interface MinifyHtmlOptions extends SqueezeOptions {
  /** Strip comments and line-break whitespace from every `.svg` in the output. Default true. */
  svg?: boolean;
}

const JS_TYPES = new Set(['', 'module', 'text/javascript', 'application/javascript', 'text/ecmascript', 'application/ecmascript']);
const JSON_TYPES = new Set(['application/json', 'application/ld+json', 'importmap', 'speculationrules']);
const RAW_BLOCK = /<(script|style|pre|textarea)\b([^>]*)>([\s\S]*?)<\/\1\s*>/gi;
const COMMENT = /<!--[\s\S]*?-->/g;
const HOLE = /<\u0000(\d+)\u0000>/g;

function toGlobal(marker: string | RegExp): RegExp {
  if (typeof marker === 'string') return new RegExp(marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g');
  return marker.global ? marker : new RegExp(marker.source, `${marker.flags}g`);
}

function markerList(opts: SqueezeOptions): RegExp[] {
  return [...DEFAULT_MARKERS, ...(opts.markers ?? [])].map(toGlobal);
}

function count(text: string, marker: RegExp): number {
  return (text.match(new RegExp(marker.source, marker.flags)) ?? []).length;
}

function hasMarker(text: string, markers: RegExp[]): boolean {
  return markers.some((m) => count(text, m) > 0);
}

function typeOf(attrs: string): string {
  const m = /\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
  return (m?.[1] ?? m?.[2] ?? m?.[3] ?? '').trim().toLowerCase();
}

/** The code oxc returns, or a LaunchwrightError that names what oxc refused. Never an empty script. */
export function minifyScript(filename: string, source: string): string {
  const out = minifySync(filename, source);
  if (out.errors.length > 0) {
    throw new LaunchwrightError('build.minify.script', `${filename} did not minify: ${out.errors.map((e) => e.message).join('; ')}`, {
      context: { filename },
    });
  }
  return out.code.trim();
}

function scriptBody(attrs: string, body: string, markers: RegExp[]): string {
  if (body.trim() === '' || hasMarker(body, markers)) return body;
  const type = typeOf(attrs);
  if (JS_TYPES.has(type)) return minifyScript(type === 'module' ? 'inline.mjs' : 'inline.js', body);
  if (JSON_TYPES.has(type)) {
    try {
      return JSON.stringify(JSON.parse(body)).replace(/<\//g, '<\\/');
    } catch (cause) {
      throw new LaunchwrightError('build.minify.json', `an inline <script type="${type}"> holds invalid JSON`, { cause });
    }
  }
  return body;
}

/**
 * Collapse whitespace. Whitespace between two tags that holds a line break is source formatting,
 * so it goes. Whitespace on one line can separate two inline elements, so it stays as one space.
 */
function collapse(text: string): string {
  return text.replace(/>[ \t\r\f\v]*\n\s*</g, '><').replace(/\s+/g, ' ');
}

/**
 * One document in, the same document with no comments, no indents and minified inline scripts out.
 *
 * `<style>`, `<pre>` and `<textarea>` bodies stay as written: a CSS minifier deletes a marker
 * comment, and the other two show their whitespace. Attribute quotes and order never change.
 * Throws LaunchwrightError when a marker count drops, so a lost substitution point fails the build.
 */
export function squeezeHtml(html: string, opts: SqueezeOptions = {}): string {
  const markers = markerList(opts);
  const holes: string[] = [];
  const parked = html.replace(RAW_BLOCK, (_all, tag: string, attrs: string, body: string) => {
    const kept = tag.toLowerCase() === 'script' ? scriptBody(attrs, body, markers) : body;
    holes.push(`<${tag}${attrs}>${kept}</${tag}>`);
    return `<\u0000${holes.length - 1}\u0000>`;
  });
  const squeezed = collapse(parked.replace(COMMENT, (c) => (hasMarker(c, markers) ? c : '')))
    .replace(HOLE, (_all, i: string) => holes[Number(i)] ?? '')
    .trim();
  for (const marker of markers) {
    const before = count(html, marker);
    const after = count(squeezed, marker);
    if (after < before) {
      throw new LaunchwrightError('build.minify.marker', `the HTML squeeze lost ${before - after} of ${before} matches of marker ${marker.source}`, {
        context: { marker: marker.source, before, after },
      });
    }
  }
  return squeezed;
}

/** The same for an SVG file: no comments, no line-break whitespace between tags. */
export function stripSvgComments(svg: string): string {
  return svg.replace(COMMENT, '').replace(/>[ \t\r\f\v]*\n\s*</g, '><').trim();
}

async function patch(path: string, transform: (text: string) => string): Promise<void> {
  const source = await readFile(path, 'utf8');
  const next = transform(source);
  if (next !== source) await writeFile(path, next);
}

/**
 * Rewrites every HTML document of the bundle and every SVG in the output folder after Vite wrote them.
 *
 * The plugin reads the files from disk in `writeBundle`, ordered last: Vite injects its own
 * `<script>` and `<link>` tags after the `transformIndexHtml` hooks, so a squeeze there gets new
 * line breaks behind it. It runs in browser environments only.
 */
export function minifyHtml(opts: MinifyHtmlOptions = {}): Plugin {
  return {
    name: 'lw-build:minify-html',
    apply: 'build',
    applyToEnvironment: (env) => isBrowserEnvironment(env.name, env.config.consumer),
    writeBundle: {
      order: 'post',
      sequential: true,
      async handler(out, bundle) {
        const config = this.environment.config;
        const dir = outputDir(config.root, out, config.build.outDir);
        for (const fileName of Object.keys(bundle).sort()) {
          if (!fileName.endsWith('.html')) continue;
          const path = join(dir, fileName);
          try {
            await patch(path, (html) => squeezeHtml(html, opts));
          } catch (cause) {
            if (cause instanceof LaunchwrightError) throw new LaunchwrightError(cause.code, `${fileName}: ${cause.message}`, { cause, context: cause.context });
            throw new LaunchwrightError('build.minify.io', `cannot squeeze ${path}`, { cause });
          }
        }
        if (opts.svg === false) return;
        for (const path of await filesUnder(dir, '.svg')) await patch(path, stripSvgComments);
      },
    },
  };
}
