// The build adapter of each example kind. `build` imports no app module: the adapter of kind `<kind>`
// is the default export of `@launchwrighthq/<kind>/example`, which the app folder of the entry resolves.
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { InlineConfig } from 'vite';
import { importFromProject } from './app-import.mts';
import type { ExampleEntry } from './entries.mts';

/** What the recorder and the example build ask of one app kind. */
export interface ExampleAdapter {
  kind: string;
  /** The app routes that the recorder visits, such as `/users`, each with its default query. */
  routes(ctx: { root: string; entry: ExampleEntry }): Promise<string[]>;
  /**
   * The client-only Vite config of the demo build: the demo entry, which answers the API from the
   * fixtures in `fixturesDir`, and the app root. `lw example build` sets `base`, the output folder
   * and `envDir: false` over it.
   */
  viteConfig(ctx: { root: string; entry: ExampleEntry; fixturesDir: string; base: string }): Promise<InlineConfig>;
}

/** The adapters that code of this process registered, by kind. Each build process has its own. */
const adapters = new Map<string, ExampleAdapter>();

/** Adds `adapter` under its kind, or replaces the adapter of that kind. Gives the call that removes it again. */
export function registerExampleAdapter(adapter: ExampleAdapter): () => void {
  adapters.set(adapter.kind, adapter);
  return () => {
    if (adapters.get(adapter.kind) === adapter) adapters.delete(adapter.kind);
  };
}

/** The adapter of `kind`. Throws `build.example.kind` when no adapter of that kind is registered. */
export function exampleAdapter(kind: string): ExampleAdapter {
  const found = adapters.get(kind);
  if (found !== undefined) return found;
  const known = adapters.size === 0 ? 'none' : [...adapters.keys()].sort().join(', ');
  throw new LaunchwrightError('build.example.kind', `No example adapter of kind ${kind} is registered. Registered kinds: ${known}.`, { context: { kind } });
}

/** The module of the adapter of `kind`. */
export function adapterModule(kind: string): string {
  return `@launchwrighthq/${kind}/example`;
}

function isAdapter(value: unknown, kind: string): value is ExampleAdapter {
  const v = value as Partial<ExampleAdapter> | null;
  return v !== null && typeof v === 'object' && v.kind === kind && typeof v.routes === 'function' && typeof v.viteConfig === 'function';
}

/**
 * The adapter of the kind of `entry`: a registered one, else the default export of
 * `adapterModule(kind)` as the app folder resolves it. Throws
 * `build.example.kind` when the app does not resolve that module, and `build.example.adapter` when
 * its default export is not an adapter of the kind.
 */
export async function loadExampleAdapter(root: string, entry: ExampleEntry): Promise<ExampleAdapter> {
  if (adapters.has(entry.kind)) return exampleAdapter(entry.kind);
  const specifier = adapterModule(entry.kind);
  const hint = `Example ${entry.name} has kind ${entry.kind}: add the package of that kind to the app.`;
  const loaded = (await importFromProject<{ default?: unknown }>(specifier, join(root, entry.app), { code: 'build.example.kind', hint })).default;
  if (!isAdapter(loaded, entry.kind)) {
    throw new LaunchwrightError('build.example.adapter', `${specifier} must default-export an example adapter of kind ${entry.kind}: { kind, routes, viteConfig }.`, {
      context: { kind: entry.kind },
    });
  }
  return loaded;
}
