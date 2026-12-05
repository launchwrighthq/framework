import { symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isServed, readServedFile, SCROLL_CSS, withScrollCss } from '../../../src/services/files.mts';
import { labProject } from '../../support/lab-project.mts';

const SERVE = ['lab/', 'apps/*/src/', 'node_modules/@fontsource*/'];

describe('isServed', () => {
  it.each([
    ['lab/pricing/index.html', true],
    ['apps/client/src/styles/tokens.css', true],
    ['node_modules/@fontsource-variable/inter/index.css', true],
    ['apps/client/vite.config.ts', false],
    ['labs/x.html', false],
    ['package.json', false],
  ])('matches %s against the serve list as %s', (path, served) => {
    expect(isServed(SERVE, path)).toBe(served);
  });
});

describe('withScrollCss', () => {
  it('puts the scroll style last in the head', () => {
    expect(withScrollCss('<html><head><link rel="stylesheet" href="t.css"></head><body></body></html>')).toBe(
      `<html><head><link rel="stylesheet" href="t.css"><style>${SCROLL_CSS}</style></head><body></body></html>`,
    );
  });

  it('adds a head to a page that has none', () => {
    expect(withScrollCss('<p>hi</p>')).toBe(`<head><style>${SCROLL_CSS}</style></head><p>hi</p>`);
  });
});

describe('readServedFile', () => {
  it('serves an html page with the scroll style', async () => {
    const root = await labProject({ 'lab/banner/index.html': '<head></head>' });
    const file = await readServedFile(root, SERVE, 'lab/banner/index.html');
    expect([file.type, file.body.toString('utf8')]).toEqual(['text/html; charset=utf-8', `<head><style>${SCROLL_CSS}</style></head>`]);
  });

  it.each([
    ['a dot segment', 'lab/banner/.hidden.css'],
    ['a parent segment', 'lab/../package.json'],
    ['a path outside the serve list', 'package.json'],
    ['a missing file', 'lab/banner/none.css'],
  ])('refuses %s with status 404', async (_case, rel) => {
    const root = await labProject({ 'lab/banner/.hidden.css': 'body{}', 'package.json': '{}' });
    await expect(readServedFile(root, SERVE, rel)).rejects.toMatchObject({ code: 'lab.files.not_served', context: { status: 404 } });
  });

  it('refuses a link that leads out of the root', async () => {
    const root = await labProject({ 'lab/banner/keep.txt': 'x' });
    const outside = await labProject({ 'secret.txt': 'secret' });
    await symlink(join(outside, 'secret.txt'), join(root, 'lab/banner/leak.txt'));
    await expect(readServedFile(root, SERVE, 'lab/banner/leak.txt')).rejects.toMatchObject({ code: 'lab.files.not_served' });
  });
});
