import { describe, expect, it } from 'vitest';
import { contrastRatio, MIN_RATIO } from '../../../src/index.mts';
import { buildTokens, renderCss } from '../../../src/services/theme-entry.mts';
import { DATA_HUES, dataPalette } from '../../../src/services/data-palette.mts';

// The surfaces of the default theme: its seed with grey neutrals, as themes/default builds them.
const tokens = buildTokens({ seed: '#cf1717', variant: 'Fidelity', neutral: 'grey' });
const SURFACES = ['surface', 'surface-container-lowest', 'surface-container'] as const;
const MODES = ['light', 'dark'] as const;
const PURPLE = '#6d28d9';

describe('dataPalette', () => {
  it('keeps the primary and every fixed hue at 3:1 or more on each surface in both modes', () => {
    const low = MODES.flatMap((mode) =>
      [tokens[mode].primary, ...DATA_HUES[mode]].flatMap((color) =>
        SURFACES.map((surface) => ({ mode, color, surface, ratio: contrastRatio(color, tokens[mode][surface]) })).filter((pair) => pair.ratio < MIN_RATIO['non-text']),
      ),
    );
    expect(low).toEqual([]);
  });

  it('leaves out the hue nearest the primary', () => {
    expect(dataPalette('light', PURPLE)).toHaveLength(7);
    expect(dataPalette('light', PURPLE)).not.toContain('#6a4ce2');
    expect(dataPalette('light', '#cf1717')).not.toContain('#d42e30');
  });

  it('puts a clearly different hue next to the primary', () => {
    expect(dataPalette('light', PURPLE)[0]).toBe('#d2580f');
    expect(dataPalette('light', '#cf1717')[0]).toBe('#2370cd');
  });

  it('gives a series the same hue in light and in dark', () => {
    const places = (mode: 'light' | 'dark') => dataPalette(mode, PURPLE).map((color) => DATA_HUES[mode].indexOf(color));
    expect(places('dark')).toEqual(places('light'));
  });
});

describe('renderCss data palette', () => {
  it('declares the primary first and the palette after it in the light and in the dark block', () => {
    const css = renderCss(tokens);
    const blocks = { light: css.slice(0, css.indexOf('@media')), dark: css.slice(css.indexOf('[data-theme="dark"] {')) };
    for (const mode of MODES) {
      expect(blocks[mode]).toContain('  --lw-data-1: var(--lw-color-primary);\n');
      dataPalette(mode, tokens.light.primary).forEach((color, i) => expect(blocks[mode]).toContain(`  --lw-data-${i + 2}: ${color};\n`));
    }
  });
});
