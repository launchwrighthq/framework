// The og gate: `lw renderer preview` renders every og template in five locales, right to
// left included, with no tofu and with the PNG hashes that fixtures/og/hashes.json commits. One
// test per locale keeps each test short. After a wanted change of a drawing, bump OG_VERSION and
// run: lw test <this file> --update-golden
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { GATE_LOCALES, rendererCommand } from '../../../../src/commands/renderer.command.mts';
import { OG_TEMPLATES } from '../../../../src/index.mts';

const MODULE = fileURLToPath(new URL('../../../../../', import.meta.url));
const HASHES = join(MODULE, 'fixtures/og/hashes.json');
const CJK = (weight: string) => `fixtures/fonts/NotoSansCJKjp-Subset-${weight}.otf`;

/** The project config of the gate: the built-in font, and a CJK subset for `ja`. */
const config = {
  renderer: {
    fonts: [
      { family: 'Noto Sans CJK JP', path: CJK('Regular'), scripts: ['cjk'], weight: 400 },
      { family: 'Noto Sans CJK JP', path: CJK('Bold'), scripts: ['cjk'], weight: 700 },
    ],
  },
};

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

const readHashes = async (file: string): Promise<Record<string, string>> => JSON.parse(await readFile(file, 'utf8')) as Record<string, string>;

/** The committed hashes of one locale. A key is `<template>/<locale>/<theme>`. */
const ofLocale = (hashes: Record<string, string>, locale: string): Record<string, string> =>
  Object.fromEntries(Object.entries(hashes).filter(([key]) => key.split('/')[1] === locale));

describe('lw renderer preview (the og gate)', () => {
  it.each(GATE_LOCALES)('renders every og template in %s, light and dark, with no tofu and the committed hashes', async (locale) => {
    const dir = await mkdtemp(join(tmpdir(), 'lw-og-preview-'));
    dirs.push(dir);
    const file = join(dir, 'hashes.json');
    const out: string[] = [];
    const err: string[] = [];
    const code = await rendererCommand.run(['preview', '--out', join(dir, 'sheet'), '--locales', locale, '--write-hashes', file], {
      cwd: MODULE,
      out: (l) => out.push(l),
      err: (l) => err.push(l),
      config,
    });
    expect(err).toEqual([]);
    expect(code).toBe(0);
    expect(out[0]).toBe(`wrote ${OG_TEMPLATES.length * 2} images and ${join(dir, 'sheet', 'index.html')}`);
    const html = await readFile(join(dir, 'sheet', 'index.html'), 'utf8');
    expect(OG_TEMPLATES.filter((t) => !html.includes(`${t.id}/${locale}.dark.png`)).map((t) => t.id)).toEqual([]);
    const rendered = await readHashes(file);
    const committed = await readHashes(HASHES);
    if (process.env['LW_TEST_UPDATE_GOLDEN'] === '1') {
      const kept = Object.fromEntries(Object.entries(committed).filter(([key]) => key.split('/')[1] !== locale || key in rendered));
      await writeFile(HASHES, `${JSON.stringify({ ...kept, ...rendered }, null, 2)}\n`);
    }
    expect(rendered).toEqual(ofLocale(await readHashes(HASHES), locale));
  });

  it('commits one hash per template, gate locale and scheme', async () => {
    expect(Object.keys(await readHashes(HASHES))).toHaveLength(OG_TEMPLATES.length * GATE_LOCALES.length * 2);
  });
});
