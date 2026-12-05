// A project installs this package under node_modules, where Node refuses to strip the types of a
// TS file. Vite, ESLint and Playwright load a config file and its package imports with Node, so
// each config entry is a plain .mjs file that loads its TS module through this function.
import { register } from 'tsx/esm/api';

let registered = false;

/**
 * Imports the TS module at `url`. The first call registers tsx in the process, without a
 * namespace, so a package that the module imports keeps one instance.
 */
export async function importTs(url) {
  if (!registered) {
    register();
    registered = true;
  }
  return import(url);
}
