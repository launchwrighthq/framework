// The console app paints the static loading screen before its JavaScript runs. The Vite config puts
// it into index.html with the brand of the console kind. Another brand than the one that the entry
// of the kind gives to `ConsoleApp` changes the name when React takes over.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { consoleKind, consoleLoaderHtml } from '@launchwrighthq/console/vite';
import { type Plugin, resolveConfig } from 'vite';
import { describe, expect, it } from 'vitest';

const APP = new URL('../../apps/console/', import.meta.url);

/** The brand text that the entry `file` gives to `ConsoleApp`. */
async function entryBrand(file: string): Promise<string | undefined> {
  return / brand="([^"]+)"/.exec(await readFile(new URL(`src/${file}`, APP), 'utf8'))?.[1];
}

/** index.html after the loader plugin of the app config, for the operator bundle or a kind bundle. */
async function pageOf(kind?: string): Promise<string> {
  const config = await resolveConfig({ root: fileURLToPath(APP), configLoader: 'runner', logLevel: 'silent', ...(kind === undefined ? {} : consoleKind({ kind })) }, 'build', 'production', 'production');
  const plugin = config.plugins.find((p: Plugin) => p.name === 'lw-console:loader');
  const { handler } = plugin?.transformIndexHtml as unknown as { handler: (html: string) => Promise<string> };
  return handler(await readFile(new URL('index.html', APP), 'utf8'));
}

describe('console index.html', () => {
  it('gets the loading screen of the operator console from the Vite config', async () => {
    const brand = await entryBrand('operator.tsx');
    const { css, markup, script } = consoleLoaderHtml({ brand: brand ?? 'no brand in operator.tsx' });
    const html = await pageOf();
    expect(html).toContain(`<script data-lw-console-theme>${script}</script>\n<style data-lw-console-loader>${css}</style>`);
    expect(html).toContain(`<div id="root">${markup}</div>`);
  });

  it('gets the partner brand in the partner bundle', async () => {
    const brand = await entryBrand('partner.tsx');
    expect(await pageOf('partner')).toContain(`<div id="root">${consoleLoaderHtml({ brand: brand ?? 'no brand in partner.tsx' }).markup}</div>`);
  });
});
