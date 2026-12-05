// The brand colors of the docs site are the primary roles of the default theme.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../../../repo/framework-config.mts';

const BRAND = join(ROOT, 'docs/site/.vitepress/theme/brand.css');
const THEME = join(ROOT, 'themes/default/css/theme.css');

function block(css: string, selector: string): string {
  const start = css.indexOf(`${selector} {`);
  return start < 0 ? '' : css.slice(start, css.indexOf('}', start));
}

// Each `--vp-*: #hex; /* --lw-token */` line as [token, the six hex digits of its value].
function brandPairs(text: string): [string, string][] {
  return [...text.matchAll(/:\s*#([0-9a-f]{6})[0-9a-f]*;\s*\/\*\s*(--lw-[\w-]+)/g)].map((m) => [m[2] ?? '', m[1] ?? '']);
}

function tokenValue(text: string, token: string): string {
  return new RegExp(`${token}:\\s*#([0-9a-f]{6});`).exec(text)?.[1] ?? 'missing';
}

describe('docs site theme', () => {
  const brand = readFileSync(BRAND, 'utf8');
  const theme = readFileSync(THEME, 'utf8');
  const modes = [
    { brand: block(brand, ':root'), theme: block(theme, '[data-theme="light"]') },
    { brand: block(brand, '.dark'), theme: block(theme, '[data-theme="dark"]') },
  ];

  it('maps each brand color of both modes to a theme token', () => {
    expect(modes.map((mode) => brandPairs(mode.brand).length)).toEqual([5, 5]);
  });

  it('copies the value of each theme token', () => {
    const wrong = modes.flatMap((mode) => brandPairs(mode.brand).filter(([token, hex]) => tokenValue(mode.theme, token) !== hex));
    expect(wrong).toEqual([]);
  });
});
