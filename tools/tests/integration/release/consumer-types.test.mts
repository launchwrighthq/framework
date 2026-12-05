// The consumer type check: a project installs the packed `kernel`, `db`,
// `mail` and `auth` with their framework dependencies, and no `notify`, `telegram` or `queue`. It
// lists no `@types` package but `@types/node`. `tsc --noEmit` with `skipLibCheck` still checks the
// `.mts` sources of the packages, so a literal import of an absent peer, or a type of an `@types`
// package that only the workspace has, fails this check. `observe` is installed with `http`,
// because `http` keeps a literal `observe` import.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { defaultVersion, packAll, ROOT } from '../../../release/pack.mjs';
import { installTarballs } from '../../../release/registry.mjs';

interface Packed {
  npm: Array<{ name: string; dir: string; tarball?: string }>;
}

interface Manifest {
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
}

const TSC = join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
const CHECKED = ['kernel', 'db', 'mail', 'auth'];
const ABSENT = ['notify', 'telegram', 'queue'];
const SCOPE = '@launchwrighthq/';

function manifestOf(module: string): Manifest {
  return JSON.parse(readFileSync(join(ROOT, 'modules', module, 'ts', 'package.json'), 'utf8')) as Manifest;
}

/** The modules of `start` and every framework module that their dependencies and required peers name. */
function frameworkClosure(start: string[]): string[] {
  const seen = new Set<string>();
  const queue = [...start];
  for (let module = queue.shift(); module !== undefined; module = queue.shift()) {
    if (seen.has(module)) continue;
    seen.add(module);
    const pkg = manifestOf(module);
    const required = Object.keys(pkg.peerDependencies ?? {}).filter((name) => pkg.peerDependenciesMeta?.[name]?.optional !== true);
    for (const name of [...Object.keys(pkg.dependencies ?? {}), ...required]) if (name.startsWith(SCOPE)) queue.push(name.slice(SCOPE.length));
  }
  return [...seen].sort();
}

/** The `@types/node` version of the workspace, which the local registry serves. */
function typesNodeVersion(): string {
  const file = createRequire(join(ROOT, 'modules', 'auth', 'ts', 'package.json')).resolve('@types/node/package.json');
  return (JSON.parse(readFileSync(file, 'utf8')) as { version: string }).version;
}

/** The compiler options of a project that `lw new` makes, for a node app. */
const COMPILER_OPTIONS = {
  target: 'ES2023',
  lib: ['ES2023', 'DOM', 'DOM.Iterable'],
  module: 'NodeNext',
  moduleResolution: 'NodeNext',
  strict: true,
  noUncheckedIndexedAccess: true,
  verbatimModuleSyntax: true,
  allowImportingTsExtensions: true,
  skipLibCheck: true,
  noEmit: true,
  types: ['node'],
};

const CONSUMER = `${CHECKED.map((m) => `import * as ${m} from '${SCOPE}${m}';`).join('\n')}\nexport const roots = [${CHECKED.join(', ')}];\n`;

describe('the consumer type check of kernel, db, mail and auth', () => {
  const modules = frameworkClosure([...CHECKED, 'observe']);
  let dir: string;

  beforeAll(async () => {
    const work = await tmpDir();
    const packed = packAll({ modules, version: defaultVersion() as string, out: join(work, 'pack'), wheels: false, dryRun: false, tarballs: true }) as Packed;
    dir = join(work, 'install');
    const project = { name: 'lw-consumer-types', private: true, type: 'module', devDependencies: { '@types/node': typesNodeVersion() } };
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'package.json'), `${JSON.stringify(project, null, 2)}\n`);
    await installTarballs({ tarballs: packed.npm.map((p) => p.tarball as string), dir });
  });

  it('installs the packages without notify, telegram and queue', () => {
    const installed = readdirSync(join(dir, 'node_modules', '@launchwrighthq')).sort();
    expect({ installed, absent: ABSENT.filter((m) => installed.includes(m)) }).toEqual({ installed: modules, absent: [] });
  });

  it('type checks a consumer of every root export with no error', () => {
    writeFileSync(join(dir, 'consumer.mts'), CONSUMER);
    writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify({ compilerOptions: COMPILER_OPTIONS, files: ['consumer.mts'] }));
    const result = spawnSync(process.execPath, [TSC, '-p', dir], { cwd: dir, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    expect([result.status, result.stdout]).toEqual([0, '']);
  });
});
