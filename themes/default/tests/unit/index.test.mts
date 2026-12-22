import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createApp } from '@launchwrighthq/kernel';
import { checkContrast, THEME, uiProvider } from '@launchwrighthq/ui';
import { themeCss } from '@launchwrighthq/ui/theme';
import { describe, expect, it } from 'vitest';
import defaultExport, { defaultTheme, defaultThemeProvider } from '../../src/index.mts';

const root = join(import.meta.dirname, '..', '..');

describe('@launchwrighthq/theme-default', () => {
  it('the committed CSS matches a fresh build (run pnpm build after a theme change)', () => {
    const fresh = themeCss(defaultTheme);
    expect(readFileSync(join(root, 'css/theme.css'), 'utf8')).toBe(fresh.css);
    expect(readFileSync(join(root, 'css/kit.css'), 'utf8')).toBe(fresh.kit);
    expect(readFileSync(join(root, 'css/tailwind.css'), 'utf8')).toBe(fresh.tailwind);
  });

  it('is the default export, named default, and passes the contrast check', () => {
    expect(defaultExport).toBe(defaultTheme);
    expect(defaultTheme.name).toBe('default');
    expect(checkContrast(defaultTheme.tokens)).toEqual([]);
  });

  it('takes the radii and the font of the admin kit', () => {
    expect(defaultTheme.scale.radius).toEqual({ sm: '12px', md: '20px', lg: '20px', full: '9999px' });
    expect(defaultTheme.scale.font.sans).toMatch(/^"Inter Variable"/);
  });

  it('has the red accent, the ink and the field border of the admin kit', () => {
    const { light, dark } = defaultTheme.tokens;
    expect([light.primary, light['on-primary'], light['on-surface'], light.outline]).toEqual(['#cf1717', '#ffffff', '#0a0a0a', '#878787']);
    expect(dark.primary).toBe('#ff4d4d');
  });

  it('its provider makes it the active theme when config ui.theme is default', async () => {
    const app = createApp({ providers: [uiProvider, defaultThemeProvider], config: { ui: { theme: 'default' } } });
    await app.boot();
    expect(app.get(THEME)).toBe(defaultTheme);
  });

  it('exports the generated CSS files', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { exports: Record<string, string> };
    expect(pkg.exports['./theme.css']).toBe('./css/theme.css');
    expect(pkg.exports['./kit.css']).toBe('./css/kit.css');
    expect(pkg.exports['./tailwind.css']).toBe('./css/tailwind.css');
  });
});
