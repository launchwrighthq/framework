import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { devTypeImports, literalPeerImports, peerGuard, undeclaredImports } from '../../../repo/check-imports.mjs';

const ts = createRequire(import.meta.url)('typescript') as unknown;

async function workspace(files: Record<string, string>): Promise<string> {
  const root = await tmpDir();
  const all: Record<string, string> = {
    'pnpm-workspace.yaml': 'packages:\n  - modules/*/ts\n',
    'package.json': JSON.stringify({ name: '@demo/root', devDependencies: { vitest: '^5.1.0', '@launchwrighthq/testing': 'workspace:*' } }),
    'modules/a/ts/package.json': JSON.stringify({ name: '@demo/a', dependencies: { zod: '^4.0.0' }, devDependencies: { vitest: '^5.1.0' } }),
    'modules/a/ts/src/index.mts': "import { z } from 'zod';\nimport { join } from 'node:path';\nimport { b } from './b.mts';\nexport const a = z.string();\n",
    ...files,
  };
  for (const [path, text] of Object.entries(all)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
  return root;
}

describe('undeclaredImports', () => {
  it('passes a package that lists every package it imports', async () => {
    const root = await workspace({ 'modules/a/ts/tests/unit/index.test.mts': "import { it } from 'vitest';\nit('runs', () => undefined);\n" });
    expect(undeclaredImports(root, ts)).toEqual([]);
  });

  it('names a test import that the package does not list, also when the root lists it', async () => {
    const root = await workspace({ 'modules/a/ts/tests/unit/index.test.mts': "import { tmpDir } from '@launchwrighthq/testing';\nconst m = await import('react-dom/client');\n" });
    expect(undeclaredImports(root, ts)).toEqual([
      { file: 'modules/a/ts/tests/unit/index.test.mts', specifier: '@launchwrighthq/testing', owner: '@demo/a' },
      { file: 'modules/a/ts/tests/unit/index.test.mts', specifier: 'react-dom/client', owner: '@demo/a' },
    ]);
  });

  it('checks the code of a module fixtures folder against the package of the module', async () => {
    const root = await workspace({ 'modules/a/fixtures/app/main.tsx': "import { z } from 'zod';\nimport { createRoot } from 'react-dom/client';\n" });
    expect(undeclaredImports(root, ts)).toEqual([{ file: 'modules/a/fixtures/app/main.tsx', specifier: 'react-dom/client', owner: '@demo/a' }]);
  });

  it('checks a file outside every module against the root package', async () => {
    const root = await workspace({ 'scripts/run.mjs': "import 'vitest';\nimport 'zod';\n" });
    expect(undeclaredImports(root, ts)).toEqual([{ file: 'scripts/run.mjs', specifier: 'zod', owner: '@demo/root' }]);
  });

  it('leaves out the templates and the private notes at the root', async () => {
    const root = await workspace({ 'templates/app/main.mts': "import 'react';\n", 'private/research/run.mts': "import 'react';\n", 'tools/run.mts': "import 'react';\n" });
    expect(undeclaredImports(root, ts)).toEqual([{ file: 'tools/run.mts', specifier: 'react', owner: '@demo/root' }]);
  });

  it('reads no import from a code sample inside a string', async () => {
    const root = await workspace({ 'modules/a/ts/tests/unit/sample.test.mts': "const text = \"import { sql } from 'drizzle-orm';\";\nexport { text };\n" });
    expect(undeclaredImports(root, ts)).toEqual([]);
  });
});

/** Package `@demo/a` with `@demo/peer` as an optional peer and `@demo/core` as a required peer. */
const PEERED = JSON.stringify({
  name: '@demo/a',
  dependencies: { zod: '^4.0.0' },
  peerDependencies: { '@demo/peer': 'workspace:*', '@demo/core': 'workspace:*' },
  peerDependenciesMeta: { '@demo/peer': { optional: true } },
});

describe('literalPeerImports', () => {
  it('names each literal import of an optional peer in shipped source with its file', async () => {
    const root = await workspace({
      'modules/a/ts/package.json': PEERED,
      'modules/a/ts/src/provider.mts': "export const load = () => import('@demo/peer');\n",
      'modules/a/ts/src/types.mts': "export type Peer = typeof import('@demo/peer/sub');\n",
      'modules/a/ts/src/job.mts': "import { job } from '@demo/peer';\nexport const j = job;\n",
    });
    expect(literalPeerImports(root, ts)).toEqual([
      { file: 'modules/a/ts/src/job.mts', specifier: '@demo/peer', owner: '@demo/a' },
      { file: 'modules/a/ts/src/provider.mts', specifier: '@demo/peer', owner: '@demo/a' },
      { file: 'modules/a/ts/src/types.mts', specifier: '@demo/peer/sub', owner: '@demo/a' },
    ]);
  });

  it('passes a variable specifier, a required peer and a test file', async () => {
    const root = await workspace({
      'modules/a/ts/package.json': PEERED,
      'modules/a/ts/src/peers.mts': "const PEER = '@demo/peer';\nexport const load = () => import(/* @vite-ignore */ PEER);\nexport const core = () => import('@demo/core');\n",
      'modules/a/ts/tests/unit/peers.test.mts': "import { job } from '@demo/peer';\nexport const j = job;\n",
    });
    expect(literalPeerImports(root, ts)).toEqual([]);
  });
});

describe('peerGuard', () => {
  const finding = (file: string) => ({ file, specifier: '@demo/peer', owner: '@demo/a' });

  it('refuses a finding outside the allow list and names a stale allow entry', () => {
    const allowed = 'modules/a/ts/src/old.mts';
    expect(peerGuard([finding(allowed), finding('modules/a/ts/src/new.mts')], [allowed, 'modules/a/ts/src/gone.mts'])).toEqual({
      refused: [finding('modules/a/ts/src/new.mts')],
      stale: ['modules/a/ts/src/gone.mts'],
    });
  });
});

/** Package `@demo/a`: `ssh2` and `@scope/lib` at runtime with their types as dev dependencies, and `react` as an optional peer. */
const DEV_TYPES = {
  name: '@demo/a',
  dependencies: { zod: '^4.0.0', ssh2: '^1.17.0', '@scope/lib': '^1.0.0' } as Record<string, string>,
  devDependencies: { '@types/ssh2': '^1.15.5', '@types/scope__lib': '^1.0.0', '@types/react': '^19.3.0' } as Record<string, string>,
  peerDependencies: { react: '^19.0.0' },
  peerDependenciesMeta: { react: { optional: true } },
};

describe('devTypeImports', () => {
  it('names a shipped import of a dependency whose @types package is only a dev dependency', async () => {
    const root = await workspace({
      'modules/a/ts/package.json': JSON.stringify(DEV_TYPES),
      'modules/a/ts/src/ssh.mts': "import { Client } from 'ssh2';\nexport type Lib = typeof import('@scope/lib/sub');\nexport const c = Client;\n",
    });
    expect(devTypeImports(root, ts)).toEqual([
      { file: 'modules/a/ts/src/ssh.mts', specifier: '@scope/lib/sub', owner: '@demo/a', types: '@types/scope__lib' },
      { file: 'modules/a/ts/src/ssh.mts', specifier: 'ssh2', owner: '@demo/a', types: '@types/ssh2' },
    ]);
  });

  it('passes @types in dependencies, an optional peer, a test file and a private package', async () => {
    const { '@types/ssh2': ssh2Types, ...devDependencies } = DEV_TYPES.devDependencies;
    const moved = { ...DEV_TYPES, dependencies: { ...DEV_TYPES.dependencies, '@types/ssh2': ssh2Types as string }, devDependencies };
    const root = await workspace({
      'pnpm-workspace.yaml': 'packages:\n  - modules/*/ts\n  - apps/*\n',
      'modules/a/ts/package.json': JSON.stringify(moved),
      'modules/a/ts/src/ssh.mts': "import { Client } from 'ssh2';\nimport { useState } from 'react';\nexport const c = [Client, useState];\n",
      'modules/a/ts/tests/unit/lib.test.mts': "import { lib } from '@scope/lib';\nexport const l = lib;\n",
      'apps/web/package.json': JSON.stringify({ name: '@demo/web', private: true, dependencies: { ssh2: '^1.17.0' }, devDependencies: { '@types/ssh2': '^1.15.5' } }),
      'apps/web/src/main.mts': "import { Client } from 'ssh2';\nexport const c = Client;\n",
    });
    expect(devTypeImports(root, ts)).toEqual([]);
  });
});
