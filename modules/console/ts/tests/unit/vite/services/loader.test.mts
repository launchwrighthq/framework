// The static loading screen: the markup and CSS of `consoleLoaderHtml`, and the plugin that puts
// them in index.html.
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import type { Plugin, ResolvedConfig } from 'vite';
import { describe, expect, it } from 'vitest';
import { LOADER_CSS } from '../../../../src/react/services/loader-css.mts';
import { consoleLoader, consoleLoaderHtml } from '../../../../src/vite/index.mts';
import { KIND_FLAG } from '../../../../src/vite/services/kinds.mts';

const PAGE = '<!doctype html>\n<html>\n  <head>\n    <title>Console</title>\n  </head>\n  <body>\n    <div id="root"></div>\n  </body>\n</html>\n';

type Handler = (html: string) => Promise<string>;

async function transform(plugin: Plugin, html: string, root = '/app', define: Record<string, unknown> = {}): Promise<string> {
  (plugin.configResolved as (config: Pick<ResolvedConfig, 'root' | 'define'>) => void)({ root, define });
  return (plugin.transformIndexHtml as { handler: Handler }).handler(html);
}

describe('consoleLoaderHtml', () => {
  it('writes the static screen with the letter mark, the name, the ring and the line', () => {
    const { css, markup } = consoleLoaderHtml({ brand: 'Podcasts' });
    expect(css).toBe(LOADER_CSS);
    expect(markup).toBe(
      '<main class="lw-console-loader" data-static="true" aria-busy="true"><div class="lw-console-loader-column" role="status">' +
        '<div class="lw-console-loader-brand"><span class="lw-console-loader-mark" aria-hidden="true">P</span><span class="lw-console-loader-name">Podcasts</span></div>' +
        '<span class="lw-console-loader-ring" aria-hidden="true"></span><p class="lw-console-loader-text">Loading the console</p></div></main>',
    );
  });

  it('escapes the name, the logo address and the label', () => {
    const { markup } = consoleLoaderHtml({ brand: { name: 'A & <B>', logo: '/l.svg?a="1"' }, label: 'Wait <now>' });
    expect(markup).toContain('<img class="lw-console-loader-mark" src="/l.svg?a=&quot;1&quot;" alt="">');
    expect(markup).toContain('<span class="lw-console-loader-name">A &amp; &lt;B&gt;</span>');
    expect(markup).toContain('<p class="lw-console-loader-text">Wait &lt;now&gt;</p>');
  });

  it('names the hash of its script as a script-src source', () => {
    const { script, scriptHash } = consoleLoaderHtml();
    expect(scriptHash).toBe(`'sha256-${createHash('sha256').update(script).digest('base64')}'`);
  });

  it('leaves the brand out when none is given', () => {
    expect(consoleLoaderHtml().markup).not.toContain('lw-console-loader-brand');
  });
});

describe('consoleLoader', () => {
  it('puts the CSS in the head and the markup in the mount element', async () => {
    const html = await transform(consoleLoader({ brand: 'Podcasts' }), PAGE);
    const { css, markup } = consoleLoaderHtml({ brand: 'Podcasts' });
    expect(html).toContain(`<style data-lw-console-loader>${css}</style>\n</head>`);
    expect(html).toContain(`<div id="root">${markup}</div>`);
  });

  it('runs the theme script before the CSS, with the nonce on both tags', async () => {
    const html = await transform(consoleLoader({ nonce: '__CSP_NONCE__' }), PAGE);
    const { css, script } = consoleLoaderHtml();
    expect(html).toContain(`<script data-lw-console-theme nonce="__CSP_NONCE__">${script}</script>\n<style data-lw-console-loader nonce="__CSP_NONCE__">${css}</style>`);
  });

  it('writes the brand of the console kind of the build, else the brand', async () => {
    const plugin = (): Plugin => consoleLoader({ brand: 'Acme', kindBrands: { partner: 'Acme partners' } });
    const kind = (name: string): Record<string, unknown> => ({ [KIND_FLAG]: JSON.stringify(name) });
    const nameOf = (html: string): string | undefined => /lw-console-loader-name">([^<]*)</.exec(html)?.[1];
    expect(nameOf(await transform(plugin(), PAGE, '/app', kind('partner')))).toBe('Acme partners');
    expect(nameOf(await transform(plugin(), PAGE, '/app', kind('operator')))).toBe('Acme');
    expect(nameOf(await transform(plugin(), PAGE))).toBe('Acme');
  });

  it('inlines the brand splash properties before the loader CSS', async () => {
    const root = await tmpDir();
    const splash = ':root { --lw-brand-splash-accent: #6d28d9; }\n';
    await writeFile(join(root, 'brand-splash.css'), splash);
    const html = await transform(consoleLoader({ brand: 'Podcasts', splash: 'brand-splash.css' }), PAGE, root);
    expect(html).toContain(`<style data-lw-console-loader>${splash}${LOADER_CSS}</style>`);
  });

  it('refuses a page with no empty mount element', async () => {
    const page = PAGE.replace('<div id="root"></div>', '<div id="app"></div>');
    await expect(transform(consoleLoader(), page)).rejects.toMatchObject({ code: 'console.loader.root' });
    await expect(transform(consoleLoader({ root: 'app' }), page)).resolves.toContain('<div id="app"><main class="lw-console-loader"');
  });

  it('refuses a splash file that cannot be read', async () => {
    const root = await tmpDir();
    await expect(transform(consoleLoader({ splash: 'missing.css' }), PAGE, root)).rejects.toMatchObject({ code: 'console.loader.splash' });
  });
});
