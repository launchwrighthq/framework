// The demo console build. `ConsoleApp` imports the hook file `demo-hook.mts`, whose `demoEntry` is
// null, so a normal bundle holds no demo code. The `consoleDemo` plugin replaces the hook with an
// import of `demo-entry.tsx` and defines the data of the demo: the base path and the fixtures.
import type { Plugin } from 'vite';

/** The end of the path of the hook file in the console package, in the workspace and in `node_modules`. */
export const DEMO_HOOK_FILE = '/src/react/services/demo-hook.mts';

/** A text that the hook file holds, so the plugin changes no other file with the same path end. */
export const DEMO_HOOK_MARKER = 'lw-console-demo-hook';

/** The global that `demo-entry.tsx` reads: the base path and the fixtures, as JSON. */
export const DEMO_DATA = '__LW_CONSOLE_DEMO_DATA__';

export interface DemoDefineData {
  /** The URL base path of the build. */
  base: string;
  fixtures: readonly unknown[];
}

/** The `define` of a demo build: the data, and an empty release stamp, so no release banner shows. */
export function demoDefines(data: DemoDefineData): Record<string, string> {
  return { [DEMO_DATA]: JSON.stringify({ base: data.base, fixtures: data.fixtures }), 'import.meta.env.LW_RELEASE': '""' };
}

/** The code that replaces the hook file: `demoEntry` imports `demo-entry.tsx` beside it. */
export function demoHookCode(): string {
  return [`export const DEMO_HOOK = ${JSON.stringify(DEMO_HOOK_MARKER)};`, "export const demoEntry = () => import('./demo-entry.tsx');", ''].join('\n');
}

/**
 * The plugin of a demo build. Its `define` comes last, so it wins over the release stamp of
 * `consolePreset`. Its transform comes first, so it sees the TypeScript source of the hook.
 */
export function consoleDemo(data: DemoDefineData): Plugin {
  return {
    name: 'lw-console:demo',
    config: { order: 'post', handler: () => ({ define: demoDefines(data) }) },
    transform: {
      order: 'pre',
      handler(code, id) {
        const file = id.split('?')[0] ?? id;
        if (!file.endsWith(DEMO_HOOK_FILE) || !code.includes(DEMO_HOOK_MARKER)) return null;
        return { code: demoHookCode(), map: null };
      },
    },
  };
}
