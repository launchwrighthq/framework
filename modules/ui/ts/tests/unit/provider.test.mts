import { BootError, createApp } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { THEME, THEMES, uiProvider } from '../../src/index.mts';
import { defineTheme, themeProvider } from '../../src/services/theme-entry.mts';

const acme = defineTheme({ name: 'acme', seed: '#c2185b', variant: 'Vibrant' });
const plain = defineTheme({ name: 'plain', seed: '#455a64', variant: 'Neutral' });

async function bootError(run: () => Promise<void>): Promise<BootError> {
  try {
    await run();
  } catch (error) {
    if (error instanceof BootError) return error;
    throw error;
  }
  throw new Error('expected a BootError');
}

describe('uiProvider', () => {
  it('binds THEME to the theme that config ui.theme names', async () => {
    const app = createApp({ providers: [uiProvider, themeProvider(acme), themeProvider(plain)], config: { ui: { theme: 'plain' } } });
    await app.boot();
    expect(app.get(THEME)).toBe(plain);
    expect([...app.get(THEMES).keys()]).toEqual(['acme', 'plain']);
    expect(app.bindings().find((b) => b.token === 'ui.theme')?.boundBy).toBe('app');
  });

  it('a missing ui.theme fails with BootError that names the key', async () => {
    const error = await bootError(async () => {
      await createApp({ providers: [uiProvider, themeProvider(acme)], config: {} }).boot();
    });
    expect(error.message).toContain('key "ui.theme"');
    expect(error.context.key).toBe('ui.theme');
    expect(error.context.module).toBe('ui');
  });

  it('an unknown theme fails boot with BootError that names the key and the registered themes', async () => {
    const error = await bootError(() => createApp({ providers: [uiProvider, themeProvider(acme)], config: { ui: { theme: 'nope' } } }).boot());
    expect(error.code).toBe('ui.theme.unknown');
    expect(error.message).toContain('key "ui.theme" names theme "nope"');
    expect(error.message).toContain('registered: acme');
    expect(error.context).toMatchObject({ module: 'ui', key: 'ui.theme', theme: 'nope', registered: ['acme'] });
  });

  it('a theme provider needs the ui provider', async () => {
    const error = await bootError(async () => {
      await createApp({ providers: [themeProvider(acme)], config: {} }).boot();
    });
    expect(error.message).toContain('requires provider "ui"');
  });

  it('two themes with one name fail boot', async () => {
    const twin = defineTheme({ name: 'acme', seed: '#000000', variant: 'Monochrome' });
    const error = await bootError(() =>
      createApp({ providers: [uiProvider, themeProvider(acme), { ...themeProvider(twin), name: 'theme-acme-2' }], config: { ui: { theme: 'acme' } } }).boot(),
    );
    expect(error.message).toContain('two providers register theme "acme"');
  });
});
