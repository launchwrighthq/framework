// `lw qa ssr` on the playground: each page of the client and of its Mini App looks the same with
// scripts off and after hydration, at 390 px and 1440 px. The build sits in a temp project root
// that links the playground folders, so no other test sees a `dist/` folder of the playground.
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type Browser, chromium } from '@playwright/test';
import { qaCommand } from '@launchwrighthq/qa-adapter';
import { type ParityReport, runSsrCheck } from '@launchwrighthq/qa-adapter/ssr';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { playgroundSections } from '../../apps/api/src/main.mts';
import { buildClient, type ClientBuild } from '../support/client-build.mts';
import { BROWSERS_PATH, headlessShell } from '../support/playground.mts';

let build: ClientBuild;
let browser: Browser;
let sections: Record<string, unknown>;
const runs = new Map<string, { code: number; lines: string[]; report: ParityReport }>();

/** Runs `fn` in the project root of the build: the client boot of the QA app finds its bundle from there. */
async function inRoot<T>(fn: () => Promise<T>): Promise<T> {
  const cwd = process.cwd();
  process.chdir(build.root);
  try {
    return await fn();
  } finally {
    process.chdir(cwd);
  }
}

async function parity(name: string, args: string[]): Promise<void> {
  const lines: string[] = [];
  const out = join(build.root, 'reports', name);
  await mkdir(out, { recursive: true });
  const opts = { cwd: build.root, env: 'local', config: sections, out: (l: string) => void lines.push(l), err: (l: string) => void lines.push(l) };
  const code = await inRoot(() => runSsrCheck([...args, '--out', out], opts, { browser }));
  const report = JSON.parse(await readFile(join(out, 'report.json'), 'utf8')) as ParityReport;
  runs.set(name, { code, lines, report });
}

beforeAll(async () => {
  build = await buildClient();
});
beforeAll(async () => {
  vi.stubEnv('PLAYWRIGHT_BROWSERS_PATH', BROWSERS_PATH);
  browser = await chromium.launch({ executablePath: headlessShell() });
  const base = playgroundSections();
  sections = { ...base, qa: { ...(base['qa'] as Record<string, unknown>), app: 'apps/api/tests/support/qa-app-built.mts', database: 'playground_qa_ssr', routes: true } };
  const err: string[] = [];
  const code = await inRoot(() => qaCommand.run(['world', 'reset'], { cwd: build.root, env: 'local', config: sections, out: () => undefined, err: (l) => void err.push(l) }));
  if (code !== 0) throw new Error(`lw qa world reset exited ${code}: ${err.join('\n')}`);
});
beforeAll(async () => parity('web', ['client']));
beforeAll(async () => parity('mini', ['client', '--mini']));
afterAll(async () => {
  vi.unstubAllEnvs();
  await browser?.close();
  await build?.remove();
});

describe('lw qa ssr on the playground', () => {
  it('passes every client page at 390 px and 1440 px', () => {
    const run = runs.get('web');
    expect({ code: run?.code, detail: run?.lines.join('\n') }).toMatchObject({ code: 0 });
    const results = run?.report.results ?? [];
    expect(results.length).toBeGreaterThan(0);
    expect(results.filter((r) => !r.pass).map((r) => `${r.url} at ${r.width}: ${r.reasons.join('; ')}`)).toEqual([]);
    expect([...new Set(results.map((r) => r.width))].sort((a, b) => a - b)).toEqual([390, 1440]);
  });

  it('passes every Mini App page with the held sign-in', () => {
    const run = runs.get('mini');
    expect({ code: run?.code, detail: run?.lines.join('\n') }).toMatchObject({ code: 0 });
    const results = run?.report.results ?? [];
    expect(results.some((r) => r.url.includes('/tg/'))).toBe(true);
    expect(results.filter((r) => !r.pass).map((r) => `${r.url} at ${r.width}: ${r.reasons.join('; ')}`)).toEqual([]);
  });
});
