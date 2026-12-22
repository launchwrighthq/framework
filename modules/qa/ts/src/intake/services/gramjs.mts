// The GramJS that the QA library loads. The library imports the npm package `telegram`, and its
// commands take no loader. When the project has `@launchwrighthq/gramjs`, which is GramJS on a
// current API layer, this hook gives the library that package instead.
import { createRequire, registerHooks } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const GRAMJS_PACKAGE = '@launchwrighthq/gramjs';
/** The file of `@launchwrighthq/gramjs` for each specifier that the library imports. */
const ENTRIES: ReadonlyMap<string, string> = new Map([
  ['telegram', 'index.js'],
  ['telegram/sessions', 'sessions/index.js'],
]);

const requireHere = createRequire(import.meta.url);

/** The folder of `@launchwrighthq/gramjs`, or undefined when the project does not have it. */
function gramJsDir(): string | undefined {
  try {
    return dirname(requireHere.resolve(`${GRAMJS_PACKAGE}/package.json`));
  } catch (cause) {
    if ((cause as { code?: unknown }).code === 'MODULE_NOT_FOUND') return undefined;
    throw cause;
  }
}

/**
 * Points the GramJS imports of the files under `libraryDir` at `@launchwrighthq/gramjs`. Without
 * that package it changes nothing, and the library loads `telegram`. Returns the undo.
 */
export function preferGramJs(libraryDir: string = dirname(requireHere.resolve('@launchwrighthq/qa-engine'))): () => void {
  const dir = gramJsDir();
  if (dir === undefined) return () => undefined;
  const library = `${pathToFileURL(libraryDir).href}/`;
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      const entry = ENTRIES.get(specifier);
      if (entry === undefined || !context.parentURL?.startsWith(library)) return nextResolve(specifier, context);
      return { url: pathToFileURL(join(dir, entry)).href, format: 'commonjs', shortCircuit: true };
    },
  });
  return () => hooks.deregister();
}
