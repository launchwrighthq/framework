import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, matchesGlob } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { type PackageCheck, packageChecks } from '../../../repo/package-checks.mts';

const json = (value: unknown): string => `${JSON.stringify(value)}\n`;

/** The files of the module `name`, whose source needs the modules `needs`. */
function moduleFiles(name: string, needs: readonly string[], more: Record<string, unknown> = {}): Record<string, string> {
  return {
    [`modules/${name}/module.toml`]: `name = "${name}"\n`,
    [`modules/${name}/ts/package.json`]: json({ name: `@launchwrighthq/${name}`, dependencies: Object.fromEntries(needs.map((n) => [`@launchwrighthq/${n}`, 'workspace:*'])), ...more }),
    [`modules/${name}/ts/tsconfig.json`]: json({ include: ['src/**/*.mts', 'tests/**/*.mts'], references: needs.map((n) => ({ path: `../../${n}/ts` })) }),
    [`modules/${name}/ts/src/index.mts`]: 'export {};\n',
    [`modules/${name}/ts/tests/unit/index.test.mts`]: 'export {};\n',
  };
}

/** kernel, db on kernel, mail on kernel, and orders on db and kernel with an optional peer mail. */
async function repository(): Promise<string> {
  const root = await tmpDir();
  const optionalMail = { peerDependencies: { '@launchwrighthq/mail': 'workspace:*' }, peerDependenciesMeta: { '@launchwrighthq/mail': { optional: true } } };
  const files = {
    'tsconfig.json': json({ files: [], references: ['db', 'kernel', 'mail', 'orders'].map((m) => ({ path: `./modules/${m}/ts` })) }),
    ...moduleFiles('kernel', []),
    ...moduleFiles('db', ['kernel']),
    ...moduleFiles('mail', ['kernel']),
    ...moduleFiles('orders', ['db', 'kernel'], optionalMail),
    'playground/apps/web/package.json': json({ name: 'web', scripts: { typecheck: 'tsc --noEmit -p .' } }),
    'playground/apps/ai/package.json': json({ name: 'ai' }),
  };
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
  return root;
}

/** The names of the checks with `when` that an edit of `file` runs. */
const runBy = (checks: readonly PackageCheck[], file: string): string[] =>
  checks.filter((check) => check.when?.some((glob) => matchesGlob(file, glob))).map((check) => check.name);

describe('packageChecks', () => {
  it('runs the checks of a package and of its dependents after an edit of its source', async () => {
    const checks = packageChecks(await repository());
    expect(runBy(checks, 'modules/mail/ts/src/index.mts')).toEqual(['typecheck:mail', 'lint:mail', 'consumer-types:mail']);
    expect(runBy(checks, 'modules/db/ts/src/index.mts')).toEqual(['typecheck:db', 'typecheck:orders', 'lint:db', 'consumer-types:db', 'consumer-types:orders']);
  });

  it('runs the type check and the lint of one package after an edit of its test', async () => {
    const checks = packageChecks(await repository());
    expect(runBy(checks, 'modules/kernel/ts/tests/unit/index.test.mts')).toEqual(['typecheck:kernel', 'lint:kernel']);
  });

  it('runs every check after a lock file edit', async () => {
    const checks = packageChecks(await repository());
    expect(runBy(checks, 'pnpm-lock.yaml')).toEqual(checks.filter((check) => check.when !== undefined).map((check) => check.name));
  });

  it('starts a type check after the nearest references of its package', async () => {
    const checks = packageChecks(await repository());
    const after = Object.fromEntries(checks.filter((check) => check.name.startsWith('typecheck:')).map((check) => [check.name, check.after]));
    expect(after).toEqual({
      'typecheck:db': ['typecheck:kernel'],
      'typecheck:kernel': undefined,
      'typecheck:mail': ['typecheck:kernel'],
      'typecheck:orders': ['typecheck:db'],
      'typecheck:playground-web': undefined,
    });
  });

  it('gives a playground app with a typecheck script a step whose inputs devbox traces', async () => {
    const checks = packageChecks(await repository());
    expect(checks.filter((check) => check.when === undefined)).toEqual([{ name: 'typecheck:playground-web', cmd: 'pnpm --dir playground/apps/web typecheck' }]);
  });
});
