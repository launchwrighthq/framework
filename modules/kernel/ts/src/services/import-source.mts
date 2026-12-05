// The import of a project source file. Node only: the kernel index leaves it out, so an edge bundle
// of the kernel never loads `node:url`.
import { isAbsolute, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LaunchwrightError, messageOf } from './errors.mts';
import { resolveImport } from './resolve-import.mts';

/** What `importSource` names in its error: the code and the kind of source, such as `route source`. */
export interface ImportSourceError {
  code: string;
  what: string;
}

/**
 * Imports one source of a project: a file path relative to `cwd`, or a package specifier that
 * resolves from `cwd`. Throws `error.code` when the source does not resolve or does not load.
 */
export async function importSource(source: string, cwd: string, error: ImportSourceError): Promise<Record<string, unknown>> {
  const local = source.startsWith('.') || isAbsolute(source);
  try {
    const url = pathToFileURL(local ? resolve(cwd, source) : resolveImport(source, cwd)).href;
    return (await import(url)) as Record<string, unknown>;
  } catch (cause) {
    throw new LaunchwrightError(error.code, `Cannot import ${error.what} ${source}: ${messageOf(cause)}`, { cause, context: { source } });
  }
}
