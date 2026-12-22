import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { initialsOf, KIT_CSS, kitClass, type RoleOverrides, type Variant } from '../../../src/index.mts';
import { defineTheme, isTheme, renderCss, tailwindTheme, themeCss } from '../../../src/services/theme-entry.mts';

describe('defineTheme', () => {
  const theme = defineTheme({ name: 'acme', seed: '#c2185b', variant: 'Vibrant' });

  it('builds the tokens, the scale and the mail and og layouts from the light roles', () => {
    expect(theme.name).toBe('acme');
    expect(theme.tokens.source).toEqual({ seed: '#c2185b', variant: 'Vibrant', contrast: 0, neutral: 'tinted' });
    expect(theme.mail.accent).toBe(theme.tokens.light.primary);
    expect(theme.mail.text).toBe(theme.tokens.light['on-surface']);
    expect(theme.mail.width).toBe(600);
    expect(theme.og).toMatchObject({ width: 1200, height: 630, background: theme.tokens.light.surface, accent: theme.tokens.light.primary });
    expect(theme.components).toEqual({});
    expect(Object.isFrozen(theme)).toBe(true);
    expect(isTheme(theme)).toBe(true);
    expect(isTheme({ name: 'x' })).toBe(false);
  });

  it('takes overrides for the scale, the components, mail and og', () => {
    const custom = defineTheme({
      name: 'custom',
      seed: '#123456',
      variant: 'Neutral',
      contrast: 0.5,
      scale: { radius: { md: '2px' }, font: { sans: 'Inter, sans-serif' } },
      components: { button: { root: 'rounded-none' } },
      mail: { width: 640 },
      og: { padding: 80 },
    });
    expect(custom.scale.radius.md).toBe('2px');
    expect(custom.scale.radius.lg).toBe('16px');
    expect(custom.mail.width).toBe(640);
    expect(custom.mail.fontFamily).toBe('Inter, sans-serif');
    expect(custom.og.padding).toBe(80);
    expect(kitClass(custom.components, 'button', 'root', 'primary')).toBe('lw-button lw-button--primary rounded-none');
  });

  it('themeCss is the variables alone, the whole kit in its layer, and the Tailwind map', () => {
    const files = themeCss(theme);
    expect(files.css).toBe(renderCss(theme.tokens, theme.scale));
    expect(files.css).not.toMatch(/^\s*\.lw-/m);
    expect(files.kit.endsWith(`@layer components.lw-kit {\n${KIT_CSS}}\n`)).toBe(true);
    expect(files.tailwind).toBe(tailwindTheme(theme.tokens));
  });

  it('puts one @import per font stylesheet at the top of the theme CSS', () => {
    const theme = defineTheme({ name: 'inter', seed: '#3b5bdb', variant: 'Fidelity', fontImports: ['@fontsource-variable/inter'] });
    const { css } = themeCss(theme);
    const firstRule = css.split('\n').find((line) => line !== '' && !line.startsWith('/*'));
    expect(firstRule).toBe('@import "@fontsource-variable/inter";');
    expect(theme.fontImports).toEqual(['@fontsource-variable/inter']);
  });

  it('refuses a font import that spans two lines', () => {
    expect(() => defineTheme({ name: 'bad', seed: '#3b5bdb', variant: 'Fidelity', fontImports: ['a\nb'] })).toThrow(LaunchwrightError);
  });

  it('sets the roles of `roles` to their exact values and keeps the others from the seed', () => {
    const plain = defineTheme({ name: 'red', seed: '#cf1717', variant: 'Fidelity' });
    const pinned = defineTheme({ name: 'red', seed: '#cf1717', variant: 'Fidelity', roles: { light: { primary: '#CF1717' }, dark: { 'on-surface': '#f5f5f5' } } });
    expect([pinned.tokens.light.primary, pinned.tokens.dark['on-surface']]).toEqual(['#cf1717', '#f5f5f5']);
    expect(pinned.tokens.light.surface).toBe(plain.tokens.light.surface);
    expect(pinned.mail.accent).toBe('#cf1717');
    expect(renderCss(pinned.tokens)).toContain('  --lw-color-primary: #cf1717;\n');
  });

  it('refuses an unknown role, a bad value and a pinned role that fails the contrast check', () => {
    const code = (roles: RoleOverrides): string | undefined => {
      try {
        defineTheme({ name: 'pinned', seed: '#cf1717', variant: 'Fidelity', roles });
      } catch (e) {
        return (e as LaunchwrightError).code;
      }
      return undefined;
    };
    expect(code({ light: { brand: '#cf1717' } as never })).toBe('ui.tokens.invalid');
    expect(code({ light: { primary: 'red' } })).toBe('ui.tokens.invalid');
    expect(code({ dark: { primary: '#ff4d4d', 'on-primary': '#ffffff' } })).toBe('ui.tokens.contrast');
  });

  it('refuses a bad name with ui.theme.invalid', () => {
    expect(() => defineTheme({ name: 'Acme Theme', seed: '#123456', variant: 'Content' })).toThrow(/theme name "Acme Theme"/);
  });

  it('wraps a token error and names the theme', () => {
    let error: unknown;
    try {
      defineTheme({ name: 'broken', seed: '#123456', variant: 'Pastel' as Variant });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(LaunchwrightError);
    expect((error as LaunchwrightError).code).toBe('ui.tokens.invalid');
    expect((error as Error).message).toMatch(/^theme "broken": variant "Pastel"/);
    expect((error as Error).cause).toBeInstanceOf(LaunchwrightError);
  });
});

describe('kitClass and initialsOf', () => {
  it('builds the base, part and modifier classes', () => {
    expect(kitClass(undefined, 'tabs', 'tab')).toBe('lw-tabs__tab');
    expect(kitClass({}, 'avatar', 'root', 'lg', false, undefined)).toBe('lw-avatar lw-avatar--lg');
    expect(kitClass({ input: { field: 'x' } }, 'input', 'field')).toBe('lw-input__field x');
  });

  it('takes the first letter of the first two words', () => {
    expect(initialsOf('Ada Lovelace')).toBe('AL');
    expect(initialsOf('  grace  ')).toBe('G');
    expect(initialsOf('Émile Zola Jr')).toBe('ÉZ');
    expect(initialsOf('')).toBe('');
  });
});
