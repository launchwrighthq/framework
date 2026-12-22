// Live check of the image templates on a real Docker: `lw test --live docker`. It needs no account.
// Each template builds a small project on one builder, then on a second, empty builder after an edit
// that changes no dependency.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { live } from '@launchwrighthq/testing';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { type ImageApp, writeDockerfiles } from '../../../src/index.mts';
import { ImageLab, projectFolder } from '../../support/image-lab.mts';

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

const NODE_API = {
  name: '@acme/api',
  version: '1.0.0',
  type: 'module',
  scripts: { start: 'acme-tool src/main.mjs' },
  dependencies: { '@acme/db': '*', '@acme/tool': '*', 'is-odd': '3.0.1' },
};

const NODE_DB = {
  name: '@acme/db',
  version: '1.0.0',
  type: 'module',
  exports: './index.mjs',
  scripts: { prepare: 'npm run gen', gen: 'npm-run-all "gen:*"', 'gen:note': 'echo generated >> note.txt' },
  dependencies: { 'npm-run-all': '4.1.5' },
};

// As patch-package does, the script patches an installed package and passes when the folder is absent.
const NODE_ROOT = {
  name: 'acme',
  private: true,
  workspaces: ['apps/*', 'packages/*'],
  scripts: { postinstall: 'if [ -d patches ]; then cat patches/is-odd.txt >> node_modules/is-odd/index.js; fi' },
};

const NODE_FILES = {
  'package.json': json(NODE_ROOT),
  'patches/is-odd.txt': 'module.exports.patched = (module.exports.patched ?? 0) + 1;\n',
  'apps/api/package.json': json(NODE_API),
  'apps/api/src/main.mjs': "import isOdd from 'is-odd';\nimport { value } from '@acme/db';\nconsole.log(`value ${value} odd ${isOdd(value)} release ${process.env.LW_RELEASE}`);\n",
  'packages/db/package.json': json(NODE_DB),
  'packages/db/index.mjs': 'export const value = 1;\n',
  // The files of a test project have no execute bit.
  'packages/tool/package.json': json({ name: '@acme/tool', version: '1.0.0', bin: { 'acme-tool': 'bin/tool.mjs' } }),
  'packages/tool/bin/tool.mjs': "#!/usr/bin/env node\nimport { resolve } from 'node:path';\nawait import(resolve(process.argv[2]));\n",
  'vendor/note/1.0.0/note.txt': 'vendored\n',
};

const NODE_LOCK = `FROM node:22-slim AS lock
WORKDIR /app
COPY . .
RUN npm install --package-lock-only --ignore-scripts
FROM scratch
COPY --from=lock /app/package-lock.json /
`;

const UV = 'COPY --from=ghcr.io/astral-sh/uv:0.11.30 /uv /bin/';
const BUILD_SYSTEM = '[build-system]\nrequires = ["hatchling"]\nbuild-backend = "hatchling.build"\n';

const pythonPackage = (name: string, dependencies: string[], more = ''): string =>
  `[project]\nname = "${name}"\nversion = "1.0.0"\nrequires-python = ">=3.12"\ndependencies = ${JSON.stringify(dependencies)}\n${more}${BUILD_SYSTEM}`;

const pythonRoot = (sources: string): string =>
  `[project]\nname = "acme"\nversion = "1.0.0"\nrequires-python = ">=3.12"\n[tool.uv]\npackage = false\n[tool.uv.workspace]\nmembers = ["apps/*", "packages/*"]\n[tool.uv.sources]\n${sources}`;

const PYTHON_FILES = {
  'pyproject.toml': pythonRoot('acme-core = { workspace = true }\nacme-client = { path = "vendor/acme-client/1.0.0/acme_client-1.0.0-py3-none-any.whl" }\n'),
  'apps/api/pyproject.toml': pythonPackage('api', ['acme-core', 'acme-client', 'anyio'], '[dependency-groups]\ndev = ["iniconfig"]\n'),
  'apps/api/src/api/__init__.py': '',
  'apps/api/src/api/__main__.py': 'import os\nimport acme_client\nimport anyio\nfrom acme_core import VALUE\n\nprint(f"value {VALUE} client {acme_client.NAME} release {os.environ[\'LW_RELEASE\']}")\n',
  'packages/core/pyproject.toml': pythonPackage('acme-core', []),
  'packages/core/src/acme_core/__init__.py': 'VALUE = 1\n',
};

const PYTHON_LOCK = `# syntax=docker/dockerfile:1
FROM python:3.12-slim AS lock
${UV}
COPY <<EOF /client/pyproject.toml
${pythonPackage('acme-client', [])}EOF
RUN mkdir -p /client/src/acme_client && echo 'NAME = "acme"' > /client/src/acme_client/__init__.py
WORKDIR /app
COPY . .
RUN uv build --wheel --out-dir vendor/acme-client/1.0.0 /client && uv lock
FROM scratch
COPY --from=lock /app/uv.lock /
COPY --from=lock /app/vendor /vendor
`;

const BARE_FILES = {
  'pyproject.toml': pythonRoot(''),
  'apps/api/pyproject.toml': pythonPackage('api', []),
  'apps/api/src/api/__init__.py': '',
  'apps/api/src/api/__main__.py': 'print("no dependency")\n',
};

const BARE_LOCK = `FROM python:3.12-slim AS lock
${UV}
WORKDIR /app
COPY . .
RUN uv lock
FROM scratch
COPY --from=lock /app/uv.lock /
`;

const INSTALLED_NODE = "const { packages } = require('/app/package-lock.json'); const at = (p) => require(`/app/${p}/package.json`).version; console.log(JSON.stringify(Object.fromEntries(Object.keys(packages).filter((p) => p.startsWith('node_modules/')).map((p) => [p, at(p)]))))";
const INSTALLED_PYTHON = "import json; from importlib.metadata import distributions; print(json.dumps({d.metadata['Name'].replace('_', '-'): d.version for d in distributions()}))";

/** The version of each package of a `uv.lock`, by name. */
function lockedPython(root: string): Record<string, string> {
  const found = readFileSync(join(root, 'uv.lock'), 'utf8').matchAll(/^\[\[package\]\]\nname = "([^"]+)"\nversion = "([^"]+)"$/gm);
  return Object.fromEntries([...found].map((m) => [m[1], m[2]]));
}

live('docker')('writeDockerfiles', () => {
  const lab = new ImageLab();

  beforeAll(() => lab.open(), 600_000);
  afterAll(() => lab.close(), 300_000);

  /** A project with its lockfile and the image files that `lw ci workflows` writes. */
  async function project(runtime: ImageApp['runtime'], files: Record<string, string>, lock: string): Promise<string> {
    const root = projectFolder(files);
    await lab.generate(root, lock);
    await writeDockerfiles(root, [{ name: 'api', runtime, path: 'apps/api' }]);
    return root;
  }

  it('keeps the npm layer of a node app after a source edit and a script edit', { timeout: 900_000 }, async () => {
    const root = await project('node', NODE_FILES, NODE_LOCK);
    expect(await lab.tagStatus('node', 'buildcache')).toBe(404);
    await lab.build('first', 'node', 'v1', root);
    expect(await lab.run('node', 'v1')).toContain('value 1 odd true release v1');

    writeFileSync(join(root, 'packages/db/index.mjs'), 'export const value = 2;\n');
    writeFileSync(join(root, 'package.json'), json({ ...NODE_ROOT, scripts: { hello: 'echo hello', ...NODE_ROOT.scripts } }));
    const reordered = Object.fromEntries(Object.entries(NODE_API.dependencies).reverse());
    writeFileSync(join(root, 'apps/api/package.json'), json({ ...NODE_API, dependencies: reordered, scripts: { lint: 'eslint .', ...NODE_API.scripts } }));
    await lab.build('second', 'node', 'v2', root);

    expect(await lab.layer('node', 'v2', 'npm ci')).toEqual(await lab.layer('node', 'v1', 'npm ci'));
    expect(await lab.run('node', 'v2')).toContain('value 2 odd false release v2');
    const { packages } = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')) as { packages: Record<string, { version?: string; link?: boolean; resolved?: string }> };
    const locked = Object.entries(packages).filter(([path]) => path.startsWith('node_modules/'));
    const versions = Object.fromEntries(locked.map(([path, p]) => [path, p.link === true ? packages[p.resolved ?? '']?.version : p.version]));
    expect(Object.keys(versions)).toContain('node_modules/is-number');
    expect(JSON.parse(await lab.run('node', 'v2', ['node', '-e', INSTALLED_NODE]))).toEqual(versions);

    // The postinstall script of the root found patches/ and ran once.
    expect(await lab.run('node', 'v2', ['node', '-p', "require('is-odd').patched"])).toBe('1\n');
    // The prepare script of a workspace ran once, with the scripts that it calls.
    expect(await lab.run('node', 'v2', ['cat', 'packages/db/note.txt'])).toBe('generated\n');
    const linked = await lab.layerTar('node', await lab.layer('node', 'v2', 'npm rebuild'));
    expect(linked.includes('node_modules/.bin/acme-tool')).toBe(true);
    expect(linked.includes('node_modules/npm-run-all/')).toBe(false);
    expect(await lab.layersWith('node', 'v2', 'app/vendor/note/1.0.0/note.txt')).toHaveLength(1);
  });

  it('keeps the package layer of a python app after a source edit and a tool section edit', { timeout: 900_000 }, async () => {
    const root = await project('python', PYTHON_FILES, PYTHON_LOCK);
    expect(await lab.tagStatus('python', 'buildcache')).toBe(404);
    await lab.build('first', 'python', 'v1', root);
    expect(await lab.run('python', 'v1')).toContain('value 1 client acme release v1');

    writeFileSync(join(root, 'packages/core/src/acme_core/__init__.py'), 'VALUE = 2\n');
    writeFileSync(join(root, 'pyproject.toml'), `${PYTHON_FILES['pyproject.toml']}[tool.ruff]\nline-length = 99\n`);
    await lab.build('second', 'python', 'v2', root);

    expect(await lab.layer('python', 'v2', 'uv pip install')).toEqual(await lab.layer('python', 'v1', 'uv pip install'));
    expect(await lab.run('python', 'v2')).toContain('value 2 client acme release v2');
    const locked = lockedPython(root);
    expect(Object.keys(locked)).toEqual(expect.arrayContaining(['idna', 'iniconfig']));
    // The image holds neither the root, which is no package, nor the dev group.
    delete locked.acme;
    delete locked.iniconfig;
    expect(JSON.parse(await lab.run('python', 'v2', ['python', '-c', INSTALLED_PYTHON]))).toEqual(locked);

    const installed = await lab.layerTar('python', await lab.layer('python', 'v2', 'uv pip install'));
    const synced = await lab.layerTar('python', await lab.layer('python', 'v2', 'uv sync'));
    expect(installed.includes('site-packages/anyio/')).toBe(true);
    expect(synced.includes('site-packages/acme_core/')).toBe(true);
    expect(synced.includes('site-packages/anyio/')).toBe(false);
    expect(installed.includes('site-packages/acme_client/')).toBe(true);
    expect(synced.includes('site-packages/acme_client/')).toBe(false);
    expect(await lab.layersWith('python', 'v2', 'app/vendor/acme-client/1.0.0/acme_client-1.0.0-py3-none-any.whl')).toHaveLength(1);
  });

  it('builds a python app with no third-party package and no vendor folder', { timeout: 900_000 }, async () => {
    const root = await project('python', BARE_FILES, BARE_LOCK);
    await lab.build('first', 'bare', 'v1', root);
    expect(await lab.run('bare', 'v1')).toContain('no dependency');
  });
});
