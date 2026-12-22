import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { assertContrast, checkContrast, CONTRAST_PAIRS, contrastRatio, MIN_RATIO, STATUS_TONES } from '../../../src/index.mts';
import { buildTokens } from '../../../src/services/theme-entry.mts';

describe('contrast check', () => {
  it('measures the WCAG ratio', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#ffffff', '#000000')).toBeCloseTo(21, 5);
    expect(contrastRatio('#777777', '#777777')).toBe(1);
    // WebAIM reference: #767676 on white is 4.54:1.
    expect(contrastRatio('#767676', '#ffffff')).toBeCloseTo(4.54, 2);
  });

  it('needs 4.5:1 for a text pair and 3:1 for a non-text pair', () => {
    expect(MIN_RATIO).toEqual({ text: 4.5, 'non-text': 3 });
    expect(CONTRAST_PAIRS).toContainEqual({ fg: 'on-primary', bg: 'primary', kind: 'text' });
    expect(CONTRAST_PAIRS).toContainEqual({ fg: 'on-surface', bg: 'surface', kind: 'text' });
    expect(CONTRAST_PAIRS).toContainEqual({ fg: 'outline', bg: 'surface', kind: 'non-text' });
  });

  it('checks the text pairs of every status tone', () => {
    for (const tone of STATUS_TONES) {
      expect(CONTRAST_PAIRS).toContainEqual({ fg: `on-${tone}`, bg: tone, kind: 'text' });
      expect(CONTRAST_PAIRS).toContainEqual({ fg: `on-${tone}-container`, bg: `${tone}-container`, kind: 'text' });
      expect(CONTRAST_PAIRS).toContainEqual({ fg: tone, bg: 'surface', kind: 'text' });
    }
    const tokens = buildTokens({ seed: '#3b5bdb', variant: 'TonalSpot' });
    const broken = { ...tokens, dark: { ...tokens.dark, 'on-warning-container': tokens.dark['warning-container'] } };
    expect(checkContrast(broken).map((f) => `${f.fg}/${f.bg}/${f.mode}`)).toEqual(['on-warning-container/warning-container/dark']);
  });

  it('throws ui.tokens.contrast and names each failing pair, mode and ratio', () => {
    const tokens = buildTokens({ seed: '#3b5bdb', variant: 'TonalSpot' });
    const broken = { ...tokens, light: { ...tokens.light, 'on-primary': tokens.light.primary }, dark: { ...tokens.dark, outline: tokens.dark.surface } };
    expect(checkContrast(broken).map((f) => `${f.fg}/${f.bg}/${f.mode}`)).toEqual(['on-primary/primary/light', 'outline/surface/dark']);
    let error: unknown;
    try {
      assertContrast(broken);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(LaunchwrightError);
    expect((error as LaunchwrightError).code).toBe('ui.tokens.contrast');
    expect((error as Error).message).toContain('on-primary on primary (light) is 1.00:1, needs 4.5:1');
    expect((error as Error).message).toContain('outline on surface (dark) is 1.00:1, needs 3:1');
  });

  it('passes a text pair at 4.5:1 and fails it just below', () => {
    const tokens = buildTokens({ seed: '#3b5bdb', variant: 'TonalSpot' });
    const at = (fg: string) => ({ ...tokens, light: { ...tokens.light, 'on-surface': fg, surface: '#ffffff' } });
    expect(checkContrast(at('#767676')).filter((f) => f.fg === 'on-surface' && f.bg === 'surface')).toEqual([]);
    expect(checkContrast(at('#777777')).filter((f) => f.fg === 'on-surface' && f.bg === 'surface')).toHaveLength(1);
  });
});
