// eslint and @vitest/eslint-plugin are optional peers of @launchwrighthq/testing: a project that
// lints installs them. A missing one fails with the install command. The error comes from the
// `errors` subpath: ESLint loads this file with Node type stripping, which the kernel root cannot pass.
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';

export const LINT_INSTALL = 'pnpm add -D eslint @vitest/eslint-plugin';

/** Imports `load()`, or throws `testing.eslint` with the install command when a lint package is missing. */
export async function importLintPackage<T>(name: string, load: () => Promise<T>): Promise<T> {
  try {
    return await load();
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== 'ERR_MODULE_NOT_FOUND') throw cause;
    throw new LaunchwrightError('testing.eslint', `${name} needs eslint and @vitest/eslint-plugin, and one of them is missing. Install them: ${LINT_INSTALL}`, {
      cause,
      context: { name },
    });
  }
}
