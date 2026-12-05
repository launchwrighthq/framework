// The consumer type check: a project installs the packed `kernel`, `db`,
// `mail` and `auth` with their framework dependencies, and no `notify`, `telegram` or `queue`. It
// lists no `@types` package but `@types/node`. `tsc --noEmit` with `skipLibCheck` still checks the
// `.mts` sources of the packages, so a literal import of an absent peer, or a type of an `@types`
// package that only the workspace has, fails this check. `observe` is installed with `http`,
// because `http` keeps a literal `observe` import.
// The second project is a console web app: it installs `console` with React and no `analytics`,
// and type checks `@launchwrighthq/console/react`, which holds the page of the online users.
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

/** The version of `name` that `module` resolves in the workspace, which the local registry serves. */
function workspaceVersion(module: string, name: string): string {
  const file = createRequire(join(ROOT, 'modules', module, 'ts', 'package.json')).resolve(`${name}/package.json`);
  return (JSON.parse(readFileSync(file, 'utf8')) as { version: string }).version;
}

// One folder for both projects, made before the first test: `tmpDir` in the `beforeAll` of a
// later suite would register its cleanup on a test that has ended.
let scratch: string;
beforeAll(async () => {
  scratch = await tmpDir();
});

/** Packs `modules`, and installs the tarballs in a new project with `devDependencies`. Returns the project folder. */
async function installConsumer(name: string, modules: string[], devDependencies: Record<string, string>): Promise<string> {
  const work = join(scratch, name);
  const packed = packAll({ modules, version: defaultVersion() as string, out: join(work, 'pack'), wheels: false, dryRun: false, tarballs: true }) as Packed;
  const dir = join(work, 'install');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), `${JSON.stringify({ name, private: true, type: 'module', devDependencies }, null, 2)}\n`);
  await installTarballs({ tarballs: packed.npm.map((p) => p.tarball as string), dir });
  return dir;
}

/** The exit status and the output of `tsc` on `source` as the one file of the project in `dir`. */
function typeCheck(dir: string, source: string, compilerOptions: Record<string, unknown>): [number | null, string] {
  writeFileSync(join(dir, 'consumer.mts'), source);
  writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify({ compilerOptions, files: ['consumer.mts'] }));
  const result = spawnSync(process.execPath, [TSC, '-p', dir], { cwd: dir, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  return [result.status, result.stdout];
}

function installedModules(dir: string): string[] {
  return readdirSync(join(dir, 'node_modules', '@launchwrighthq')).sort();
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
    dir = await installConsumer('lw-consumer-types', modules, { '@types/node': workspaceVersion('auth', '@types/node') });
  });

  it('installs the packages without notify, telegram and queue', () => {
    const installed = installedModules(dir);
    expect({ installed, absent: ABSENT.filter((m) => installed.includes(m)) }).toEqual({ installed: modules, absent: [] });
  });

  it('type checks a consumer of every root export with no error', () => {
    expect(typeCheck(dir, CONSUMER, COMPILER_OPTIONS)).toEqual([0, '']);
  });
});

/** What a console web app lists itself: React and its types. */
const CONSOLE_PACKAGES = ['@types/node', '@types/react', '@types/react-dom', 'react', 'react-dom'];
const CONSOLE_CONSUMER = `import * as consoleReact from '${SCOPE}console/react';\nexport const roots = [consoleReact];\n`;

describe('the consumer type check of the console web app', () => {
  const modules = frameworkClosure(['console', 'observe']);
  let dir: string;

  beforeAll(async () => {
    dir = await installConsumer('lw-console-consumer-types', modules, Object.fromEntries(CONSOLE_PACKAGES.map((name) => [name, workspaceVersion('console', name)])));
  });

  it('installs the console without the analytics package', () => {
    const installed = installedModules(dir);
    expect({ installed, analytics: installed.includes('analytics') }).toEqual({ installed: modules, analytics: false });
  });

  it('type checks a consumer of the React console with no error', () => {
    expect(typeCheck(dir, CONSOLE_CONSUMER, { ...COMPILER_OPTIONS, jsx: 'react-jsx' })).toEqual([0, '']);
  });
});
