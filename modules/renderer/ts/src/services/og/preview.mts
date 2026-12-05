// The contact sheet of the og templates: every template in every locale and scheme, as PNG files,
// an HTML page that shows them side by side, and the sha256 of each PNG for the gate.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sha256 } from '@launchwrighthq/kernel/fs';
import { escapeHtml } from '@launchwrighthq/kernel';
import type { RendererService } from '../renderer.mts';
import type { OgMode } from './brand.mts';
import { isRtl } from './layout.mts';
import { sampleProps } from './samples.mts';

export interface ContactSheetOptions {
  renderer: RendererService;
  /** The template ids, in the order of the sheet. */
  templates: readonly string[];
  locales: readonly string[];
  themes: readonly OgMode[];
  /** The output folder. */
  out: string;
  /** A brand for every card. Default: the default brand of the templates. */
  brand?: unknown;
}

export interface ContactSheetEntry {
  template: string;
  locale: string;
  theme: OgMode;
  /** The PNG path relative to the output folder. */
  file: string;
  sha256: string;
  width: number;
  height: number;
  /** The characters of the props that the fonts of the locale draw as tofu. */
  missing: string[];
}

/** The key of an entry in `hashes.json`: `<template>/<locale>/<theme>`. */
export const entryKey = (e: Pick<ContactSheetEntry, 'template' | 'locale' | 'theme'>): string => `${e.template}/${e.locale}/${e.theme}`;

/** The text of the props that a card draws: every string that is not an image or a logo. */
export function drawnText(props: unknown): string {
  const out: string[] = [];
  const walk = (v: unknown, key: string): void => {
    if (key === 'brand' && typeof v === 'object') {
      const name = (v as { name?: unknown } | null)?.name;
      if (typeof name === 'string') out.push(name);
      return;
    }
    if (typeof v === 'string') {
      if (key !== 'src' && key !== 'theme' && !v.startsWith('data:')) out.push(v);
    } else if (Array.isArray(v)) {
      for (const x of v) walk(x, key);
    } else if (typeof v === 'object' && v !== null) {
      for (const [k, x] of Object.entries(v)) walk(x, k);
    }
  };
  walk(props, '');
  return out.join(' ');
}


function page(entries: readonly ContactSheetEntry[], opts: ContactSheetOptions): string {
  const rows = opts.templates
    .map((t) => {
      const cells = entries
        .filter((e) => e.template === t)
        .map(
          (e) => `<figure${e.missing.length > 0 ? ' class="tofu"' : ''}><a href="${escapeHtml(e.file)}"><img src="${escapeHtml(e.file)}" width="${e.width / 4}" height="${e.height / 4}" loading="lazy" alt="${escapeHtml(entryKey(e))}"></a>
<figcaption><b>${escapeHtml(e.locale)}</b> ${e.theme}${isRtl(e.locale) ? ' rtl' : ''} <code>${e.sha256.slice(0, 10)}</code>${e.missing.length > 0 ? ` <em>tofu: ${escapeHtml(e.missing.join(' '))}</em>` : ''}</figcaption></figure>`,
        )
        .join('\n');
      return `<section><h2>${escapeHtml(t)}</h2><div class="row">${cells}</div></section>`;
    })
    .join('\n');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>og templates</title>
<style>
:root{color-scheme:light dark;--bg:#f6f6f9;--fg:#1b1b21;--muted:#5d5e6a;--card:#fff;--bad:#b3261e}
@media (prefers-color-scheme:dark){:root{--bg:#121318;--fg:#e4e1e9;--muted:#a3a3b0;--card:#1e1f25;--bad:#f2b8b5}}
body{margin:0;padding:24px 16px;background:var(--bg);color:var(--fg);font:14px/1.4 system-ui,sans-serif}
h1{font-size:20px;margin:0 0 4px}p{color:var(--muted);margin:0 0 24px}
h2{font-size:15px;margin:24px 0 8px;font-family:ui-monospace,monospace}
.row{display:flex;gap:12px;overflow-x:auto;padding-bottom:8px}
figure{margin:0;flex:none;background:var(--card);border-radius:10px;padding:8px}
figure img{display:block;border-radius:6px;max-width:100%;height:auto}
figcaption{margin-top:6px;color:var(--muted)}figcaption b{color:var(--fg)}
figure.tofu{outline:2px solid var(--bad)}em{color:var(--bad);font-style:normal}
</style></head><body>
<h1>og templates</h1>
<p>${entries.length} images: ${opts.templates.length} templates, locales ${escapeHtml(opts.locales.join(', '))}, schemes ${opts.themes.join(', ')}. Each image links to its PNG.</p>
${rows}
</body></html>
`;
}

/**
 * Renders each template in each locale and scheme with its sample props, writes
 * `<out>/<template>/<locale>.<theme>.png`, `<out>/index.html` and `<out>/hashes.json`, and gives
 * the entries. The ink check runs on the text of each card.
 */
export async function writeContactSheet(opts: ContactSheetOptions): Promise<ContactSheetEntry[]> {
  const entries: ContactSheetEntry[] = [];
  for (const template of opts.templates) {
    const size = opts.renderer.template(template).size;
    await mkdir(join(opts.out, template), { recursive: true });
    for (const locale of opts.locales) {
      const sample = sampleProps(template, locale);
      const { missing } = await opts.renderer.fonts.inkCheck(drawnText(sample), { locale });
      for (const theme of opts.themes) {
        const props = { ...sample, theme, ...(opts.brand === undefined ? {} : { brand: opts.brand }) };
        const png = await opts.renderer.render(template, props, { locale, format: 'png' });
        const file = `${template}/${locale}.${theme}.png`;
        await writeFile(join(opts.out, file), png.bytes);
        entries.push({ template, locale, theme, file, sha256: sha256(png.bytes), width: size.width, height: size.height, missing });
      }
    }
  }
  const hashes = Object.fromEntries(entries.map((e) => [entryKey(e), e.sha256]));
  await writeFile(join(opts.out, 'hashes.json'), `${JSON.stringify(hashes, null, 2)}\n`);
  await writeFile(join(opts.out, 'index.html'), page(entries, opts));
  return entries;
}

/** The differences between two hash maps, one line per key. */
export function compareHashes(expected: Readonly<Record<string, string>>, actual: Readonly<Record<string, string>>): string[] {
  const keys = [...new Set([...Object.keys(expected), ...Object.keys(actual)])].sort();
  return keys.flatMap((k) => {
    const a = expected[k];
    const b = actual[k];
    if (a === b) return [];
    if (a === undefined) return [`${k}: new image ${b?.slice(0, 12)}, not in the committed hashes`];
    if (b === undefined) return [`${k}: in the committed hashes, not rendered`];
    return [`${k}: ${a.slice(0, 12)} committed, ${b.slice(0, 12)} rendered`];
  });
}
