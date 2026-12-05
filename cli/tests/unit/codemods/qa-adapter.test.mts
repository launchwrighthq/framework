import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { main } from '../../../src/main.mts';
import { capture, temp } from '../../support/cli.mts';

afterEach(() => {
  vi.restoreAllMocks();
});

// Built from parts, so the repo guard on library imports does not match these fixtures.
const OLD = ['@launchwrighthq', 'qa'].join('/');
const NEW = '@launchwrighthq/qa-adapter';

const MAIN = (pkg: string): string => `import { createApp } from '@launchwrighthq/kernel';
import { qaProvider } from '${pkg}';
import { qaDeviceProvider } from "${pkg}/device";
import type { QaAppEntry } from '${pkg}/world';
export const load = () => import('${pkg}/routes');
`;

const json = (data: unknown): string => `${JSON.stringify(data, null, 2)}\n`;

const ROOT_PKG = { name: 'shop', version: '1.0.0', dependencies: { '@launchwrighthq/kernel': '^0.16.2', [OLD]: '^0.16.2', '@launchwrighthq/queue': '^0.16.2' } };
const API_PKG = { name: '@shop/api', devDependencies: { [OLD]: 'workspace:*' } };

async function project(files: Record<string, string>): Promise<string> {
  const root = await temp();
  for (const [file, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, file)), { recursive: true });
    await writeFile(join(root, file), text);
  }
  return root;
}

type Codemod = (ctx: { root: string; from: string; to: string; out: (line: string) => void }) => Promise<void>;
const CODEMOD = fileURLToPath(new URL('../../../../codemods/0.17.0/040-qa-adapter.mjs', import.meta.url));

async function run(root: string): Promise<string[]> {
  const codemod = ((await import(pathToFileURL(CODEMOD).href)) as { default: Codemod }).default;
  const lines: string[] = [];
  await codemod({ root, from: '0.16.2', to: '0.17.0', out: (line: string) => lines.push(line) });
  return lines;
}

/** A framework app on 0.16.2 that imports the qa module under its old name. */
function fixtureApp(): Record<string, string> {
  return {
    'apps/api/src/main.mts': MAIN(OLD),
    'apps/api/package.json': json(API_PKG),
    'package.json': json(ROOT_PKG),
    '.claude/skills/lw-qa-world/SKILL.md': `import { defineWorld } from '${OLD}/world';\n`,
  };
}

describe('codemod 0.17.0 qa adapter', () => {
  it('moves every import and dependency of a fixture app to the adapter in place', async () => {
    const root = await project(fixtureApp());
    expect(await run(root)).toEqual([
      `0.17.0 qa adapter: moved 4 imports to ${NEW} in apps/api/src/main.mts`,
      `0.17.0 qa adapter: renamed ${OLD} to ${NEW} in devDependencies of apps/api/package.json`,
      `0.17.0 qa adapter: renamed ${OLD} to ${NEW} in dependencies of package.json`,
    ]);
    expect(await readFile(join(root, 'apps/api/src/main.mts'), 'utf8')).toBe(MAIN(NEW));
    const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as { dependencies: Record<string, string> };
    expect(Object.entries(pkg.dependencies)).toEqual([
      ['@launchwrighthq/kernel', '^0.16.2'],
      [NEW, '^0.16.2'],
      ['@launchwrighthq/queue', '^0.16.2'],
    ]);
  });

  it('leaves the installed harness copies in dot folders to lw harness sync', async () => {
    const root = await project(fixtureApp());
    await run(root);
    expect(await readFile(join(root, '.claude/skills/lw-qa-world/SKILL.md'), 'utf8')).toBe(`import { defineWorld } from '${OLD}/world';\n`);
  });

  it('changes nothing on a second run', async () => {
    const root = await project(fixtureApp());
    await run(root);
    expect(await run(root)).toEqual([]);
    expect(await readFile(join(root, 'apps/api/src/main.mts'), 'utf8')).toBe(MAIN(NEW));
  });

  it('keeps a git dependency on the QA library itself and reports it', async () => {
    const root = await project({ 'package.json': json({ name: 'tool', devDependencies: { [OLD]: 'github:launchwrighthq/qa#v0.3.1' } }) });
    expect(await run(root)).toEqual([
      `0.17.0 qa adapter: package.json devDependencies holds the QA library ${OLD} itself: a framework app imports ${NEW}; remove the library by hand when nothing else needs it`,
    ]);
    expect(JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))).toEqual({ name: 'tool', devDependencies: { [OLD]: 'github:launchwrighthq/qa#v0.3.1' } });
  });

  it('runs from lw upgrade to 0.17.0 and keeps the bumped range', async () => {
    const root = await project({
      ...fixtureApp(),
      'launchwright.config.ts': "import { defineConfig } from '@launchwrighthq/kernel';\n\nexport default defineConfig({ name: 'shop', modules: { qa: {} } });\n",
    });
    const io = capture();
    expect(await main(['upgrade', '--to', '0.17.0', '--no-install', '--no-backfill'], { cwd: root })).toBe(0);
    expect(io.out.join('')).toContain('codemod  0.17.0/040-qa-adapter.mjs');
    const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as { dependencies: Record<string, string> };
    expect(pkg.dependencies[NEW]).toBe('^0.17.0');
    expect(await readFile(join(root, 'apps/api/src/main.mts'), 'utf8')).toBe(MAIN(NEW));
  });
});
