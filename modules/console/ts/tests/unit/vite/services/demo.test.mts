// The demo build plugin: the defines, the hook transform, and real `vite build` runs of the console
// fixture app with and without the plugin.
import type { Plugin } from 'vite';
import { describe, expect, it } from 'vitest';
import { consoleDemo, DEMO_DATA, DEMO_HOOK_MARKER, demoDefines, demoHookCode } from '../../../../src/vite/index.mts';
import { recorder, viteBuild } from '../../../support/vite-build.mts';

const BASE = '/framework/examples/admin/';
const ME = { method: 'GET', path: '/v1/console/me', query: '', status: 200, body: { permissions: [] } };

/** Keeps the code of each chunk of a build. */
function chunkCode(into: string[]): Plugin {
  return {
    name: 'test-chunk-code',
    generateBundle(_o, bundle) {
      for (const out of Object.values(bundle)) if (out.type === 'chunk') into.push(out.code);
    },
  };
}

type Transform = (code: string, id: string) => { code: string } | null;

function transformOf(plugin: Plugin): Transform {
  return (plugin.transform as { handler: Transform }).handler;
}

describe('demoDefines', () => {
  it('defines the data as JSON and an empty release stamp', () => {
    const define = demoDefines({ base: BASE, fixtures: [ME] });
    expect(JSON.parse(define[DEMO_DATA] as string)).toEqual({ base: BASE, fixtures: [ME] });
    expect(define['import.meta.env.LW_RELEASE']).toBe('""');
  });
});

describe('consoleDemo', () => {
  it('replaces the hook file that holds the marker with the import of the demo entry', () => {
    const transform = transformOf(consoleDemo({ base: BASE, fixtures: [] }));
    const hook = `export const DEMO_HOOK = '${DEMO_HOOK_MARKER}';\nexport const demoEntry = null;`;
    expect(transform(hook, '/repo/modules/console/ts/src/react/services/demo-hook.mts?v=1')).toEqual({ code: demoHookCode(), map: null });
    expect(demoHookCode()).toContain("import('./demo-entry.tsx')");
  });

  it('leaves a file with the same path end and no marker unchanged', () => {
    const transform = transformOf(consoleDemo({ base: BASE, fixtures: [] }));
    expect(transform('export const demoEntry = null;', '/repo/other/src/react/services/demo-hook.mts')).toBeNull();
    expect(transform(DEMO_HOOK_MARKER, '/repo/modules/console/ts/src/react/services/app.tsx')).toBeNull();
  });

  it('keeps every demo file out of a console build without the plugin', async () => {
    const ids: string[] = [];
    await viteBuild('console-app', { plugins: [recorder(ids)] });
    expect(ids.some((id) => id.endsWith('/src/react/services/app.tsx'))).toBe(true);
    expect(ids.filter((id) => /\/src\/react\/services\/(demo|ui-elements)|\/http\/ts\/src\/demo\/|\/stories\//.test(id))).toEqual([]);
  });

  it('builds the demo entry, the stories and the data into a console build with the plugin', async () => {
    const ids: string[] = [];
    const code: string[] = [];
    await viteBuild('console-app', { plugins: [consoleDemo({ base: BASE, fixtures: [ME] }), recorder(ids), chunkCode(code)] });
    expect(ids.some((id) => id.endsWith('/src/react/services/demo-entry.tsx'))).toBe(true);
    expect(ids.some((id) => id.endsWith('/src/react/services/stories/index.mts'))).toBe(true);
    expect(code.some((c) => c.includes(BASE) && c.includes('/v1/console/me'))).toBe(true);
    expect(code.some((c) => c.includes(DEMO_DATA))).toBe(false);
  });
});
