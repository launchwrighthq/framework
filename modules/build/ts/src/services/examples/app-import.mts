// Loads a package that a project folder resolves, not one that `build` lists: the adapter of a kind,
// the fixture names of `http` and Playwright are dependencies of the project.
import { pathToFileURL } from 'node:url';
import { LaunchwrightError, resolveImport } from '@launchwrighthq/kernel';

/**
 * The module `specifier` as the folder `dir` or a parent resolves it. Throws `code` with `hint` when
 * the folder does not resolve it.
 */
export async function importFromProject<T>(specifier: string, dir: string, failure: { code: string; hint: string }): Promise<T> {
  let file: string;
  try {
    file = resolveImport(specifier, dir);
  } catch (cause) {
    throw new LaunchwrightError(failure.code, `${dir} does not resolve ${specifier}. ${failure.hint}`, { cause, context: { specifier, dir } });
  }
  return (await import(pathToFileURL(file).href)) as T;
}
