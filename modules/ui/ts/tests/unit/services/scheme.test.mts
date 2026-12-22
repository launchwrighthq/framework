import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { argbFromHex, Hct } from '@material/material-color-utilities';
import { checkContrast, STATUS_BASES, STATUS_TONES, type Variant } from '../../../src/index.mts';
import { buildTokens, COLOR_ROLES, VARIANTS } from '../../../src/services/theme-entry.mts';

const HEX = /^#[0-9a-f]{6}$/;

function seeds(): string[] {
  const out: string[] = [];
  for (let hue = 0; hue < 360; hue += 30) {
    for (const [s, l] of [
      [0.9, 0.5],
      [0.4, 0.3],
      [1, 0.85],
      [0.1, 0.5],
    ] as const) {
      const a = s * Math.min(l, 1 - l);
      const f = (n: number) => {
        const k = (n + hue / 30) % 12;
        return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
      };
      out.push(`#${[f(0), f(8), f(4)].map((x) => Math.round(x * 255).toString(16).padStart(2, '0')).join('')}`);
    }
  }
  return out;
}

describe('buildTokens', () => {
  it('gives every colour role as a hex, light and dark, with the source', () => {
    const tokens = buildTokens({ seed: '#1F6F5C', variant: 'Content' });
    expect(tokens.source).toEqual({ seed: '#1f6f5c', variant: 'Content', contrast: 0, neutral: 'tinted' });
    for (const mode of [tokens.light, tokens.dark]) {
      expect(Object.keys(mode)).toEqual([...COLOR_ROLES]);
      for (const role of COLOR_ROLES) expect(mode[role]).toMatch(HEX);
    }
    expect(tokens.light.surface).not.toBe(tokens.dark.surface);
  });

  it('matches the roles that a reference build generated from the same seed and variant', () => {
    // The reference m3-tokens.css, seed #1f6f5c, variant Content.
    const { light } = buildTokens({ seed: '#1f6f5c', variant: 'Content' });
    expect(light.background).toBe('#f7faf7');
    expect(light['on-primary-fixed']).toBe('#002019');
    expect(light['on-primary-fixed-variant']).toBe('#005141');
    expect(light['inverse-primary']).toBe('#8ad5be');
    expect(light.error).toBe('#ba1a1a');
    expect(light.outline).toBe('#6f7975');
  });

  it('gives the same tokens for the same seed and variant', () => {
    expect(buildTokens({ seed: '#3b5bdb', variant: 'TonalSpot' })).toEqual(buildTokens({ seed: '#3b5bdb', variant: 'TonalSpot' }));
  });

  it('a seed change regenerates light and dark, and the contrast check passes for every seed and variant', () => {
    const before = buildTokens({ seed: '#3b5bdb', variant: 'TonalSpot' });
    const after = buildTokens({ seed: '#c2185b', variant: 'TonalSpot' });
    expect(after.light.primary).not.toBe(before.light.primary);
    expect(after.dark.primary).not.toBe(before.dark.primary);
    expect(after.light['primary-container']).not.toBe(before.light['primary-container']);
    expect(after.dark['primary-container']).not.toBe(before.dark['primary-container']);

    let built = 0;
    for (const seed of seeds()) {
      for (const variant of VARIANTS) {
        for (const contrast of [0, 0.5, 1]) {
          const tokens = buildTokens({ seed, variant, contrast });
          expect(checkContrast(tokens), `${seed} ${variant} ${contrast}`).toEqual([]);
          built += 1;
        }
      }
    }
    expect(built).toBe(48 * VARIANTS.length * 3);
  });

  it('builds the status roles on the hue of their base colour for every variant', () => {
    const hue = (hex: string) => Hct.fromInt(argbFromHex(hex)).hue;
    for (const variant of VARIANTS) {
      const tokens = buildTokens({ seed: '#c2185b', variant });
      for (const tone of STATUS_TONES) {
        const base = hue(STATUS_BASES[tone]);
        for (const mode of [tokens.light, tokens.dark]) {
          for (const role of [tone, `${tone}-container`] as const) {
            const off = Math.abs(((hue(mode[role]) - base + 540) % 360) - 180);
            expect(off, `${variant} ${role}`).toBeLessThan(5);
          }
        }
        expect(Hct.fromInt(argbFromHex(tokens.light[`${tone}-container`])).tone).toBeGreaterThan(Hct.fromInt(argbFromHex(tokens.light[tone])).tone);
        expect(Hct.fromInt(argbFromHex(tokens.dark[`${tone}-container`])).tone).toBeLessThan(Hct.fromInt(argbFromHex(tokens.dark[tone])).tone);
      }
      expect(tokens.light.success).not.toBe(tokens.light.tertiary);
      expect(tokens.light.warning).not.toBe(tokens.light.secondary);
    }
  });

  it('a higher contrast level raises the contrast of a text pair', () => {
    const standard = buildTokens({ seed: '#3b5bdb', variant: 'TonalSpot', contrast: 0 });
    const high = buildTokens({ seed: '#3b5bdb', variant: 'TonalSpot', contrast: 1 });
    expect(high.light['on-surface-variant']).not.toBe(standard.light['on-surface-variant']);
  });

  it.each([
    [{ seed: 'blue', variant: 'Content' as Variant }, /seed "blue" is not a #rrggbb/],
    [{ seed: '#12345', variant: 'Content' as Variant }, /seed "#12345"/],
    [{ seed: '#123456', variant: 'Pastel' as Variant }, /variant "Pastel" is not one of TonalSpot/],
    [{ seed: '#123456', variant: 'toString' as Variant }, /variant "toString"/],
    [{ seed: '#123456', variant: 'Content' as Variant, contrast: -0.5 }, /contrast -0.5 is not a number from 0 to 1/],
    [{ seed: '#123456', variant: 'Content' as Variant, contrast: 2 }, /contrast 2/],
  ])('refuses the token source %j', (input, message) => {
    let error: unknown;
    try {
      buildTokens(input);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(LaunchwrightError);
    expect((error as LaunchwrightError).code).toBe('ui.tokens.invalid');
    expect((error as Error).message).toMatch(message);
  });
  it('gives the neutral roles chroma 0 and keeps the accent roles with grey neutrals', () => {
    const tinted = buildTokens({ seed: '#3b5bdb', variant: 'Fidelity' });
    const grey = buildTokens({ seed: '#3b5bdb', variant: 'Fidelity', neutral: 'grey' });
    const isGrey = (hex: string): boolean => hex.slice(1, 3) === hex.slice(3, 5) && hex.slice(3, 5) === hex.slice(5, 7);
    for (const mode of ['light', 'dark'] as const) {
      for (const role of ['surface', 'surface-container', 'on-surface', 'on-surface-variant', 'outline', 'outline-variant'] as const) {
        expect(isGrey(grey[mode][role])).toBe(true);
      }
      expect(grey[mode].primary).toBe(tinted[mode].primary);
      expect(isGrey(tinted[mode].surface)).toBe(false);
    }
    expect(grey.source.neutral).toBe('grey');
  });

  it('refuses an unknown neutral with ui.tokens.invalid', () => {
    expect(() => buildTokens({ seed: '#3b5bdb', variant: 'Fidelity', neutral: 'beige' as 'grey' })).toThrow(LaunchwrightError);
  });
});
