import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { archiveLines, ArchiveReader, unpackTo } from '../../../repo/qa-archive.mts';

const SLUG = 'my-change';

async function folder(files: Record<string, Buffer | string>): Promise<string> {
  const dir = await tmpDir();
  for (const [path, data] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), data);
  }
  return dir;
}

function read(lines: string[]): ArchiveReader {
  const reader = new ArchiveReader();
  for (const line of lines) reader.take(line);
  return reader;
}

describe('archiveLines', () => {
  it('carries binary files through output that holds other lines', async () => {
    const image = randomBytes(40_000);
    const dir = await folder({ [`${SLUG}.md`]: '# QA\n', [`assets/${SLUG}/desktop-a.b.png`]: image });
    const [first, ...rest] = archiveLines(dir);
    const reader = new ArchiveReader();
    expect([first as string, '==> a devbox line', ...rest].map((line) => reader.take(line)).filter((taken) => !taken)).toEqual([false]);
    const files = reader.files();
    expect(files?.map((f) => f.path)).toEqual([`assets/${SLUG}/desktop-a.b.png`, `${SLUG}.md`]);
    expect(files?.[0]?.data.equals(image)).toBe(true);
  });

  it('refuses a folder over the limit and names the largest files first', async () => {
    const dir = await folder({ 'small.png': Buffer.alloc(100), 'large.webm': Buffer.alloc(3 * 1024 * 1024) });
    expect(() => archiveLines(dir, 1024 * 1024)).toThrow(/3\.0 MB, over the limit of 1\.0 MB[\s\S]*large\.webm\n.*small\.png/);
  });
});

describe('ArchiveReader', () => {
  it('gives null when the output holds no archive', () => {
    expect(read(['==> setup', 'lw-qa: the pass exited 1']).files()).toBeNull();
  });

  it('refuses an archive that lost a line', async () => {
    const lines = archiveLines(await folder({ 'a.png': randomBytes(40_000) }));
    expect(lines.length).toBeGreaterThan(2);
    expect(() => read(lines.slice(1)).files()).toThrow(/cut or changed/);
  });

  it('refuses an archive with no end line', async () => {
    const lines = archiveLines(await folder({ 'a.png': randomBytes(10) }));
    expect(() => read(lines.slice(0, -1)).files()).toThrow(/cut or changed/);
  });
});

describe('unpackTo', () => {
  const report = { path: `${SLUG}.md`, data: Buffer.from('# QA\n') };

  it('refuses a path outside the target and writes nothing', async () => {
    const dir = await tmpDir();
    const target = join(dir, SLUG);
    for (const path of ['../escape.txt', '/srv/escape.txt', 'assets/../../escape.txt']) {
      expect(() => unpackTo(target, SLUG, [report, { path, data: Buffer.from('x') }])).toThrow(/is outside/);
    }
    expect(existsSync(target)).toBe(false);
    expect(existsSync(join(dir, 'escape.txt'))).toBe(false);
  });

  it('replaces the files of an earlier run', async () => {
    const target = await folder({ [`${SLUG}.md`]: 'old', [`assets/${SLUG}/old.png`]: 'old' });
    unpackTo(target, SLUG, [report]);
    expect(readFileSync(join(target, `${SLUG}.md`), 'utf8')).toBe('# QA\n');
    expect(existsSync(join(target, `assets/${SLUG}/old.png`))).toBe(false);
  });

  it('refuses a folder that holds evidence and no report', async () => {
    const target = await folder({ [`assets/${SLUG}/old.png`]: 'old' });
    expect(() => unpackTo(target, SLUG, [report])).toThrow(/no earlier run/);
    expect(existsSync(join(target, `assets/${SLUG}/old.png`))).toBe(true);
  });

  it('leaves the files that no run writes', async () => {
    const target = await folder({ 'issue-1/issue.json': '{}' });
    unpackTo(target, SLUG, [report]);
    expect(existsSync(join(target, 'issue-1/issue.json'))).toBe(true);
  });
});
