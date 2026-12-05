import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { edgeConfig } from '../../../src/config.mts';
import { beginRetention, pagesNotFoundWarning, probeLines, type RetentionSetup, retentionLine, type SiteRetention } from '../../../src/services/client-deploy.mts';
import { MemoryArchive } from '../../support/archive-store.mts';

const NOW = 1_800_000_000_000;
const open: SiteRetention[] = [];

afterEach(async () => {
  for (const run of open.splice(0)) await run.close();
});

async function build(files: Record<string, string>): Promise<string> {
  const dir = await tmpDir();
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(dir, path, '..'), { recursive: true });
    await writeFile(join(dir, path), text);
  }
  return dir;
}

function setup(over: { retention?: Record<string, unknown>; store?: MemoryArchive; installed?: boolean; off?: boolean } = {}): { setup: RetentionSetup; warnings: string[] } {
  const warnings: string[] = [];
  const archive = { env: 'production', installed: over.installed ?? true, ...(over.store !== undefined ? { store: over.store } : {}) };
  return { warnings, setup: { config: edgeConfig.parse({ retention: over.retention ?? {} }).retention, archive, ...(over.off ? { off: true } : {}), now: NOW, warn: (l) => warnings.push(l) } };
}

async function begin(s: RetentionSetup, folder: string): Promise<SiteRetention> {
  const run = await beginRetention(s, 'lw-web', folder);
  open.push(run);
  return run;
}

describe('beginRetention', () => {
  it('merges the archived chunks into a copy and leaves the build folder as built', async () => {
    const store = new MemoryArchive();
    await store.put(`chunk-archive/lw-web/${NOW - 1000}/old-a1.js`, new TextEncoder().encode('old'));
    const folder = await build({ 'index.html': '<p>', 'assets/new-b2.js': 'new' });
    const { setup: s, warnings } = setup({ store });
    const run = await begin(s, folder);
    expect(run.folder).not.toBe(folder);
    expect((await readdir(join(run.folder, 'assets'))).sort()).toEqual(['new-b2.js', 'old-a1.js']);
    expect(await readdir(join(folder, 'assets'))).toEqual(['new-b2.js']);
    expect(await run.finish()).toBe(true);
    expect(run.report).toEqual({ status: 'retained', merged: 1, archived: 1, pruned: 0 });
    expect(store.keys()).toEqual([`chunk-archive/lw-web/${NOW - 1000}/old-a1.js`, `chunk-archive/lw-web/${NOW}/new-b2.js`]);
    expect(warnings).toEqual([]);
  });

  it('skips with the warn line of spec 2.6 when the environment has no storage driver', async () => {
    const folder = await build({ 'assets/a.js': 'a' });
    const { setup: s, warnings } = setup();
    const run = await begin(s, folder);
    expect(warnings).toEqual(['warn retention skipped: no storage driver for env production; run lw add storage or set drivers.production.storage']);
    expect(run.report).toEqual({ status: 'skipped', merged: 0, archived: 0, pruned: 0, reason: 'no storage driver for env production; run lw add storage or set drivers.production.storage' });
    expect(run.folder).toBe(folder);
  });

  it('throws edge.retention.required for a skip when retention is required', async () => {
    const folder = await build({ 'assets/a.js': 'a' });
    const { setup: s, warnings } = setup({ retention: { required: true } });
    await expect(beginRetention(s, 'lw-web', folder)).rejects.toMatchObject({ code: 'edge.retention.required', context: { site: 'lw-web' } });
    expect(warnings).toHaveLength(1);
  });

  it('skips with a warn line when the build has no asset folder', async () => {
    const folder = await build({ 'index.html': '<p>' });
    const { setup: s, warnings } = setup({ store: new MemoryArchive() });
    const run = await begin(s, folder);
    expect(warnings).toEqual([`warn retention skipped: no ${join(folder, 'assets')}`]);
    expect(run.report.status).toBe('skipped');
  });

  it('ships the build folder with a warn line when the store fails in the merge', async () => {
    const store = new MemoryArchive();
    store.failOn = 'list';
    const folder = await build({ 'assets/a.js': 'a' });
    const { setup: s, warnings } = setup({ store });
    const run = await begin(s, folder);
    expect(warnings).toEqual(['warn retention failed: The archive store failed: store list is down']);
    expect(run.report).toMatchObject({ status: 'failed', reason: 'The archive store failed: store list is down' });
    expect(run.folder).toBe(folder);
  });

  it('reports an archive failure, and fails the run only when retention is required', async () => {
    for (const required of [false, true]) {
      const store = new MemoryArchive();
      const { setup: s, warnings } = setup({ store, retention: { required } });
      const run = await begin(s, await build({ 'assets/a.js': 'a' }));
      store.failOn = 'put';
      expect(await run.finish()).toBe(!required);
      expect(warnings).toEqual(['warn retention archive failed: The archive store failed: store put is down']);
      expect(run.report.status).toBe('failed');
    }
  });

  it('turns retention off for one run with --no-retain and says so', async () => {
    const store = new MemoryArchive();
    const { setup: s, warnings } = setup({ store, off: true, retention: { required: true } });
    const run = await begin(s, await build({ 'assets/a.js': 'a' }));
    expect(warnings).toEqual(['warn retention off for this run of lw-web: --no-retain']);
    expect(run.report).toMatchObject({ status: 'skipped', reason: '--no-retain' });
    expect(store.calls).toEqual([]);
  });

  it('stays quiet when the storage module is not installed and retention is not enabled', async () => {
    const { setup: s, warnings } = setup({ installed: false });
    const run = await begin(s, await build({ 'assets/a.js': 'a' }));
    expect(warnings).toEqual([]);
    expect(run.report).toMatchObject({ status: 'skipped', reason: 'the storage module is not installed' });
  });

  it('throws edge.retention.required before upload when retention is required and the storage module is not installed', async () => {
    const { setup: s, warnings } = setup({ installed: false, retention: { required: true } });
    await expect(beginRetention(s, 'lw-web', await build({ 'assets/a.js': 'a' }))).rejects.toMatchObject({
      code: 'edge.retention.required',
      context: { site: 'lw-web', reason: 'no storage driver for env production; run lw add storage or set drivers.production.storage' },
    });
    expect(warnings).toEqual(['warn retention skipped: no storage driver for env production; run lw add storage or set drivers.production.storage']);
  });

  it('skips the retention with a warn line when the build folder is a file', async () => {
    const parent = await build({ 'dist-file': 'not a folder' });
    const folder = join(parent, 'dist-file');
    const { setup: s, warnings } = setup({ store: new MemoryArchive() });
    const run = await begin(s, folder);
    expect(warnings).toEqual([`warn retention skipped: no ${join(folder, 'assets')}`]);
    expect(run.report).toMatchObject({ status: 'skipped', reason: `no ${join(folder, 'assets')}` });
    expect(run.folder).toBe(folder);
  });

  it('warns without the storage module when edge.retention.enabled is true', async () => {
    const { setup: s, warnings } = setup({ installed: false, retention: { enabled: true } });
    await begin(s, await build({ 'assets/a.js': 'a' }));
    expect(warnings).toEqual(['warn retention skipped: no storage driver for env production; run lw add storage or set drivers.production.storage']);
  });
});

describe('retentionLine', () => {
  it('summarizes a retained site and gives nothing for a skip', () => {
    expect(retentionLine('lw-web', { status: 'retained', merged: 2, archived: 3, pruned: 1 })).toBe('retained lw-web: merged 2, archived 3, pruned 1');
    expect(retentionLine('lw-web', { status: 'skipped', merged: 0, archived: 0, pruned: 0 })).toBeUndefined();
  });
});

describe('probeLines', () => {
  it('prints one line per request with the location and the problem', () => {
    const lines = probeLines({
      url: 'https://app.example.test/',
      ok: false,
      checks: [
        { path: '/', status: 200, contentType: 'text/html', ok: true },
        { path: '/lw-probe-route', status: 307, contentType: '', location: '/', ok: false, problem: 'redirect loop risk' },
      ],
    });
    expect(lines).toEqual(['ok   https://app.example.test/ 200 text/html', 'FAIL https://app.example.test/lw-probe-route 307 location / (redirect loop risk)']);
  });
});

describe('pagesNotFoundWarning', () => {
  it('warns for an asset folder with no top-level 404.html', async () => {
    const folder = await build({ 'index.html': '<p>', 'assets/a.js': 'a' });
    expect(await pagesNotFoundWarning(folder, 'assets')).toBe(`warn ${folder} has assets/ and no 404.html: Pages answers a missing chunk with the app shell; add a top-level 404.html`);
  });

  it('gives nothing with a 404.html or with no asset folder', async () => {
    expect(await pagesNotFoundWarning(await build({ '404.html': 'x', 'assets/a.js': 'a' }), 'assets')).toBeUndefined();
    expect(await pagesNotFoundWarning(await build({ 'index.html': 'x' }), 'assets')).toBeUndefined();
  });
});
