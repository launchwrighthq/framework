// The bundle guard: a Vite plugin that fails the build when a module it forbids ends up in the
// output, for example a platform-only console page in the tenant console bundle.
import { sep } from 'node:path';
import type { Plugin } from 'vite';
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';

/** A forbidden module: a part of its path (with `/` separators) or a RegExp on the path. */
export type ForbiddenModule = string | RegExp;

export interface BundleGuardOptions {
  /** The modules that no chunk of the build may carry. */
  forbid: readonly ForbiddenModule[];
  /** The name in the error, for example `tenant console`. Default `bundle`. */
  bundle?: string;
}

/** The module path with `/` separators and without a Vite query (`?used`, `?v=`). */
export function modulePath(id: string): string {
  const clean = id.split('?')[0] ?? id;
  return sep === '/' ? clean : clean.split(sep).join('/');
}

/** The forbidden module ids among `ids`, each with the chunk that carries it, sorted. */
export function forbiddenIn(chunks: ReadonlyArray<{ fileName: string; moduleIds: readonly string[] }>, forbid: readonly ForbiddenModule[]): string[] {
  const found = new Set<string>();
  for (const chunk of chunks) {
    for (const id of chunk.moduleIds) {
      const path = modulePath(id);
      if (forbid.some((f) => (typeof f === 'string' ? path.includes(f) : f.test(path)))) found.add(`${path} (in ${chunk.fileName})`);
    }
  }
  return [...found].sort();
}

/**
 * Fails `vite build` when a chunk carries a forbidden module. The check runs on the final chunks,
 * so a module that tree shaking removed passes, and a lazy chunk counts the same as the entry.
 */
export function bundleGuard(opts: BundleGuardOptions): Plugin {
  if (opts.forbid.length === 0) throw new LaunchwrightError('console.bundle_guard.forbid', 'bundleGuard needs at least one entry in forbid.');
  return {
    name: 'lw-console-bundle-guard',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const chunks = Object.values(bundle).flatMap((out) => (out.type === 'chunk' ? [{ fileName: out.fileName, moduleIds: out.moduleIds }] : []));
      const found = forbiddenIn(chunks, opts.forbid);
      if (found.length > 0) {
        this.error(`The ${opts.bundle ?? 'bundle'} carries ${found.length} forbidden module(s): ${found.join(', ')}`);
      }
    },
  };
}
