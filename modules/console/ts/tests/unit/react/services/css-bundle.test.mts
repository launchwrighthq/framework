// A bundle holds the CSS parts of the console components that it uses.
import { fileURLToPath } from 'node:url';
import { tmpDir } from '@launchwrighthq/testing';
import { build, type Plugin } from 'vite';
import { describe, expect, it } from 'vitest';
import consolePlugins from '../../../vitest.plugins.mts';

const KIT = fileURLToPath(new URL('../../../../src/react/index.mts', import.meta.url));

/** The CSS of a production build of one page that uses `names` of the console kit. */
async function cssOf(...names: string[]): Promise<string> {
  const page: Plugin = {
    name: 'console-page',
    resolveId: (id) => (id === 'console-page' ? '\0console-page' : null),
    load: (id) => (id === '\0console-page' ? `import { ${names.join(', ')} } from ${JSON.stringify(KIT)};\nglobalThis.used = [${names.join(', ')}];\n` : null),
  };
  const root = await tmpDir();
  const result = await build({
    root,
    envDir: root,
    configFile: false,
    logLevel: 'silent',
    ...consolePlugins,
    plugins: [page],
    build: { write: false, minify: false, cssMinify: false, rollupOptions: { input: 'console-page' } },
  });
  return (Array.isArray(result) ? result : [result])
    .flatMap((r) => ('output' in r ? r.output : []))
    .map((o) => (o.type === 'asset' && o.fileName.endsWith('.css') ? String(o.source) : ''))
    .join('\n');
}

describe('the CSS of a console bundle', () => {
  it('holds the bar list rules and no grid, calendar, map or shell rule for a page with one BarList', async () => {
    const css = await cssOf('BarList');
    expect(css).toContain('.lw-console-bar-list');
    expect(css).toContain('@layer components.lw-console');
    expect(['.lw-console-grid ', '.lw-console-calendar', '.lw-console-map', '.lw-console-sidebar'].filter((name) => css.includes(name))).toEqual([]);
  });

  it('holds the shell, page and screen rules and no grid, calendar or map rule for ConsoleApp alone', async () => {
    const css = await cssOf('ConsoleApp');
    expect(['.lw-console-sidebar', '.lw-console-header', '.lw-console-actions', '.lw-console-screen', '.lw-console-loader'].filter((name) => !css.includes(name))).toEqual([]);
    expect(['.lw-console-grid ', '.lw-console-calendar', '.lw-console-map > svg', '.lw-console-phone'].filter((name) => css.includes(name))).toEqual([]);
  });
});
