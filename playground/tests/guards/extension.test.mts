// The extension check, source side: the project owns a stub file that `lw add` keeps and overrides a stub page,
// and no file under modules/ or node_modules changes. These checks read and compare source files,
// so they are guards. The driver, binding, template and config checks of the extension check are in
// tests/integration/extension.test.mts.
import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { findPageFiles, pageName } from '@launchwrighthq/build';
import type { PageModule, SolidPage } from '@launchwrighthq/client/solid';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { loadCatalogue, placeholders } from '../../../cli/src/catalogue.mts';
import { copyTree } from '../../../cli/src/scaffold.mts';
import { clientRenderer } from '../support/client-renderer.mts';
import { type Booted, bootPlayground, PLAYGROUND, REPO, request } from '../support/playground.mts';

const open: Booted[] = [];
afterEach(async () => {
  for (const b of open.splice(0)) await b.app.shutdown();
});
const scratch: string[] = [];

/** The node_modules folders of the project: a file in them that changes is a framework edit. */
const NODE_MODULES = [join(REPO, 'node_modules'), join(PLAYGROUND, 'node_modules')];
/** The caches that Vite and Vitest write under node_modules while the tests run. */
const TOOL_CACHES = ['.vite', '.vite-temp', '.vitest', '.vitest-cache', '.cache'];
let startMarker = '';
/** The status before the tests: a release writes its version files before the gate runs. */
let startStatus = '';

/** The `git status --porcelain` lines of the tracked framework folders. */
function frameworkStatus(): string {
  return execFileSync('git', ['status', '--porcelain', '--', 'modules', 'cli', 'skeleton'], { cwd: REPO, encoding: 'utf8' });
}

beforeAll(async () => {
  await mkdir(join(PLAYGROUND, '.lw'), { recursive: true });
  const dir = await mkdtemp(join(PLAYGROUND, '.lw', 'marker-'));
  scratch.push(dir);
  startMarker = join(dir, 'start');
  await writeFile(startMarker, '');
  startStatus = frameworkStatus();
});
afterAll(async () => {
  for (const dir of scratch) await rm(dir, { recursive: true, force: true });
});

describe('extension without a framework edit', () => {
  it('keeps the project copy of a stub page when the module stubs are written again', async () => {
    await mkdir(join(PLAYGROUND, '.lw'), { recursive: true });
    const dir = await mkdtemp(join(PLAYGROUND, '.lw', 'stubs-'));
    scratch.push(dir);
    await cp(join(PLAYGROUND, 'apps'), join(dir, 'apps'), { recursive: true });
    const catalogue = await loadCatalogue(REPO);
    const http = catalogue.modules.get('http');
    expect(http?.stubsDir).toBeTruthy();
    const states = await copyTree(http!.stubsDir!, dir, { ...placeholders(catalogue, ['http'], 'playground'), __LW_RANGE__: 'workspace:*' });
    expect(states.find((s) => s.file === 'apps/api/src/routes.mts')?.state).toBe('kept');
    expect(await readFile(join(dir, 'apps/api/src/routes.mts'), 'utf8')).toBe(await readFile(join(PLAYGROUND, 'apps/api/src/routes.mts'), 'utf8'));
  });

  it('serves the project copy of a stub page, and writing the auth stubs again keeps it', async () => {
    const dir = await mkdtemp(join(PLAYGROUND, '.lw', 'page-'));
    scratch.push(dir);
    await cp(join(PLAYGROUND, 'apps/client/src'), join(dir, 'apps/client/src'), { recursive: true });
    const file = 'apps/client/src/pages/auth/sign-in.page.tsx';
    const marker = 'Welcome back to the playground';
    const stub = await readFile(join(dir, file), 'utf8');
    expect(stub).not.toContain(marker);
    await writeFile(join(dir, file), stub.replace('<main>', `<main>\n      <h1 data-override="project">${marker}</h1>`));

    const catalogue = await loadCatalogue(REPO);
    const auth = catalogue.modules.get('auth');
    expect(auth?.stubsDir).toBeTruthy();
    const states = await copyTree(auth!.stubsDir!, dir, { ...placeholders(catalogue, ['auth'], 'playground'), __LW_RANGE__: 'workspace:*' }, 'solid');
    expect(states.find((s) => s.file === file)?.state).toBe('kept');
    expect(await readFile(join(dir, file), 'utf8')).toContain(marker);

    // The page map of the project copy, as the generated entries of the build name its page files.
    type Pages = Record<string, () => Promise<PageModule<SolidPage>>>;
    const pagesDir = join(dir, 'apps/client/src/pages');
    const pages: Pages = Object.fromEntries(
      (await findPageFiles(pagesDir)).map((file) => [pageName(pagesDir, file), () => import(/* @vite-ignore */ pathToFileURL(file).href) as Promise<PageModule<SolidPage>>]),
    );
    const renderer = (map: Pages) => () => clientRenderer({ pages: map });
    const overridden = await bootPlayground({ renderer: renderer(pages) });
    open.push(overridden);
    const res = await request(overridden.hono, '/sign-in');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('<h1 data-override="project"');
    expect(html).toContain(marker);

    // The control: the stub page of the module renders without the project heading.
    const stubPage = () => import('../../apps/client/src/pages/auth/sign-in.page.tsx') as Promise<PageModule<SolidPage>>;
    const plain = await bootPlayground({ renderer: renderer({ ...pages, 'auth/sign-in': stubPage }) });
    open.push(plain);
    const control = await (await request(plain.hono, '/sign-in')).text();
    expect(control).toContain('<main');
    expect(control).not.toContain(marker);
  });

  it('changes no tracked framework file', () => {
    expect(frameworkStatus()).toBe(startStatus);
  });

  it('changes no file under node_modules', () => {
    const prune = TOOL_CACHES.flatMap((name) => ['-path', `*/node_modules/${name}`, '-prune', '-o']);
    const changed = NODE_MODULES.flatMap((dir) =>
      execFileSync('find', [dir, ...prune, '-newer', startMarker, '-type', 'f', '-print'], { encoding: 'utf8' })
        .split('\n')
        .filter((line) => line !== ''),
    );
    expect(changed).toEqual([]);
  });
});
