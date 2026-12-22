import { describe, expect, it } from 'vitest';
import { defineTheme, themeCss } from '../../../src/services/theme-entry.mts';

const cssOf = (aliases: Record<string, string>): string => themeCss(defineTheme({ name: 'acme', seed: '#3b5bdb', variant: 'TonalSpot', aliases })).css;

describe('the aliases of a theme', () => {
  it('declares each alias as a var() of the kit variable, on the root and on each data-theme element', () => {
    expect(cssOf({ '--bg': '--lw-color-surface', '--speed': '--lw-motion' })).toContain(
      '\n:root,\n[data-theme] {\n  --bg: var(--lw-color-surface);\n  --speed: var(--lw-motion);\n}\n',
    );
  });

  it('adds no rule for a theme without aliases', () => {
    expect(cssOf({})).not.toContain(':root,\n[data-theme] {');
  });

  it.each([
    ['an unknown kit variable', { '--bg': '--lw-color-nope' }, 'alias --bg names "--lw-color-nope"'],
    ['a name that is no CSS variable', { bg: '--lw-color-surface' }, 'alias "bg" must be a CSS variable'],
    ['a name of the kit', { '--lw-bg': '--lw-color-surface' }, 'alias "--lw-bg" must be a CSS variable outside --lw-'],
  ])('refuses an alias with %s', (_case, aliases, message) => {
    expect(() => cssOf(aliases)).toThrow(message);
  });
});
