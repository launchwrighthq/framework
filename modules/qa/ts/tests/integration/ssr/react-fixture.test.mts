// A React project with server rendering on, built with lw build and served by its QA app: the http
// and client providers, with the page renderer bound by the client boot from dist/web/. The copy
// in a temp folder resolves its packages through a link to the node_modules of this package.
import { cp, readFile, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildWebApp } from '@launchwrighthq/build';
import { type ResolvedApp, resolveApps } from '@launchwrighthq/kernel';
import { tmpDir } from '@launchwrighthq/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser } from '@playwright/test';
import { runSsrCheck } from '../../../src/ssr/services/command.mts';
import type { ParityReport } from '../../../src/ssr/services/report.mts';
import { launchHeadlessShell } from '../../support/chromium.mts';

const FIXTURE = join(import.meta.dirname, '..', '..', '..', '..', 'fixtures', 'react-ssr');
const PACKAGES = join(import.meta.dirname, '..', '..', '..', 'node_modules');

const apps = resolveApps({ apps: { api: { runtime: 'node', path: 'apps/api' }, web: { runtime: 'web', path: 'apps/web', servedBy: 'api' } } });
// The fixture app opens no database; PGlite only lets the QA world name one without a server.
const sections = { apps, db: { driver: 'pglite' }, qa: { app: 'apps/api/src/main.mts', database: 'react_fixture_qa' } };

let root: string;
let cwd: string;
let browser: Browser;

/** Builds like a deploy: Vitest sets NODE_ENV to `test`, and the React build reads it. */
async function buildInProduction(app: ResolvedApp): Promise<void> {
  const before = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    await buildWebApp({ root, app, config: { logLevel: 'silent' } });
  } finally {
    process.env.NODE_ENV = before;
  }
}

beforeAll(async () => {
  root = join(await tmpDir(), 'react-ssr');
  await cp(FIXTURE, root, { recursive: true });
  await symlink(PACKAGES, join(root, 'node_modules'), 'dir');
  await buildInProduction(apps.find((a) => a.name === 'web') as ResolvedApp);
  // The client boot finds the project root from the working folder, as `lw` does in a project.
  cwd = process.cwd();
  process.chdir(root);
  browser = await launchHeadlessShell();
});

afterAll(async () => {
  process.chdir(cwd);
  await browser.close();
});

describe('lw qa ssr on a React fixture app', () => {
  it('passes every server-rendered page at 390 px and 1440 px', async () => {
    const out = join(root, 'report');
    const lines: string[] = [];
    const opts = { cwd: root, env: 'local', config: sections, out: (l: string) => void lines.push(l), err: (l: string) => void lines.push(l) };
    const code = await runSsrCheck(['web', '--out', out], opts, { browser });
    const app = (await import(pathToFileURL(join(root, 'apps/api/src/main.mts')).href)) as { logLines: string[] };
    expect(code, [...lines, ...app.logLines.filter((l) => l.includes('"error"'))].join('\n')).toBe(0);
    const report = JSON.parse(await readFile(join(out, 'report.json'), 'utf8')) as ParityReport;
    expect(report.results.map((r) => [r.url, r.width, r.pass])).toEqual([
      ['/', 390, true],
      ['/', 1440, true],
      ['/items/1', 390, true],
      ['/items/1', 1440, true],
      ['/items/2', 390, true],
      ['/items/2', 1440, true],
    ]);
    // The root of the fixture sets the hydration mark in an effect: no note means React hydrated.
    expect(report.results.flatMap((r) => r.notes)).toEqual([]);
    expect(report.listed).toEqual([
      { page: 'tag', route: '/tags/:tag', status: 'skipped' },
      { page: 'later', route: '/later', status: 'client-rendered' },
    ]);
  });
});
