// The browser code of the client imports `@launchwrighthq/kernel`, and the kernel index imports
// `node:crypto`, `node:fs/promises` and `node:path` for its server code. The Vite dev server
// gives a node built-in to the browser as a module that throws at the first read of a named
// import, so the page stops while it loads. This dev server plugin gives the browser a stub of
// each `node:` module instead: every export throws when code calls it, and no earlier. Server
// (SSR) code keeps the real module, and a production build never runs the plugin.
import { builtinModules } from 'node:module';
import type { Plugin } from 'vite';

const PREFIX = '\0playground-node-stub:';
const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

/** The source of the stub of one node built-in, with the export names of the real module. */
function stubSource(name: string): string {
  const real = process.getBuiltinModule(`node:${name}`) as Record<string, unknown>;
  const names = Object.keys(real).filter((n) => n !== 'default' && IDENTIFIER.test(n));
  return [
    `const unavailable = (what) => () => { throw new Error('node:${name} ' + what + ' runs on the server only; the browser got a stub'); };`,
    ...names.map((n) => `export const ${n} = unavailable(${JSON.stringify(n)});`),
    `export default {};`,
  ].join('\n');
}

/** A dev server plugin: each `node:` import of browser code resolves to a stub. */
export function browserNodeStubs(): Plugin {
  return {
    name: 'playground:browser-node-stubs',
    apply: 'serve',
    enforce: 'pre',
    resolveId(id, _importer, opts) {
      if (opts?.ssr || !id.startsWith('node:') || !builtinModules.includes(id.slice('node:'.length))) return null;
      return `${PREFIX}${id.slice('node:'.length)}`;
    },
    load(id) {
      return id.startsWith(PREFIX) ? stubSource(id.slice(PREFIX.length)) : null;
    },
  };
}
