// The console app paints the static loading screen before its JavaScript runs. index.html holds a
// copy of the output of `consoleLoaderHtml`, so the copy must stay equal to the generator: a stale
// copy draws another box than the React screen, and the page jumps when React takes over.
import { readFile } from 'node:fs/promises';
import { consoleLoaderHtml } from '@launchwrighthq/console/vite';
import { describe, expect, it } from 'vitest';

const INDEX = new URL('../../apps/console/index.html', import.meta.url);

describe('console index.html', () => {
  it('holds the current static loader in the head and the mount element', async () => {
    const html = await readFile(INDEX, 'utf8');
    const { css, markup } = consoleLoaderHtml({ brand: 'Playground' });
    expect(html, 'paste consoleLoaderHtml({ brand: "Playground" }).css into the style tag').toContain(`<style data-lw-console-loader>${css}</style>`);
    expect(html, 'paste consoleLoaderHtml({ brand: "Playground" }).markup into #root').toContain(`<div id="root">${markup}</div>`);
  });
});
