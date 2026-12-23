import { describe, expect, it } from 'vitest';
import { KIT_CSS } from '../../../src/index.mts';
import { defineTheme, themeCss } from '../../../src/services/theme-entry.mts';

const NAMES = ['motion-fast', 'motion', 'motion-slow', 'ease', 'ease-out', 'layer-nav', 'layer-sheet', 'layer-toast', 'hit', 'inset-top', 'inset-bottom', 'text-xs', 'text-sm', 'text-md', 'text-lg', 'text-xl', 'text-display'];

describe('the client variables of a theme', () => {
  const { css } = themeCss(defineTheme({ name: 'acme', seed: '#3b5bdb', variant: 'TonalSpot' }));

  it('declares each variable in every theme', () => {
    expect(NAMES.filter((name) => !css.includes(`  --lw-${name}: `))).toEqual([]);
  });

  it('sets the motion to 0 under reduced motion, after the declarations', () => {
    const still = css.indexOf('@media (prefers-reduced-motion: reduce) {\n  :root { --lw-motion-fast: 0ms; --lw-motion: 0ms; --lw-motion-slow: 0ms; }');
    expect(still).toBeGreaterThan(css.indexOf('--lw-motion-slow: 320ms'));
  });

  it('takes one time of the scale and keeps the others', () => {
    const own = themeCss(defineTheme({ name: 'slow', seed: '#3b5bdb', variant: 'TonalSpot', scale: { motion: { base: '300ms' } } })).css;
    expect(own).toContain('--lw-motion: 300ms;');
    expect(own).toContain('--lw-motion-fast: 120ms;');
  });

  it('has a fallback at each use in the kit, for a theme file from an older version', () => {
    const uses = KIT_CSS.match(/var\(--lw-(?:motion|ease|layer|hit|inset|text)[a-z-]*[,)]/g) ?? [];
    expect(uses.length).toBeGreaterThan(0);
    expect(uses.filter((use) => use.endsWith(')'))).toEqual([]);
  });
});
