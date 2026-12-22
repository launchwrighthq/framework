// The sidebar colours of a theme: the dark default, the overrides per mode and the refusals.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { SIDEBAR_COLORS, SIDEBAR_ROLES, type SidebarOverrides } from '../../../src/index.mts';
import { defineTheme, themeCss } from '../../../src/services/theme-entry.mts';

/** The theme CSS of a theme with these sidebar colours. */
function cssWith(sidebar?: SidebarOverrides): string {
  return themeCss(defineTheme({ name: 'acme', seed: '#3b5bdb', variant: 'Fidelity', ...(sidebar === undefined ? {} : { sidebar }) })).css;
}

/** The value of a `--lw-sidebar-*` variable. */
const valueOf = (css: string, role: string): string | undefined => new RegExp(`\\n  --lw-sidebar-${role}: ([^\\n]+);\\n`).exec(css)?.[1];

function codeOf(sidebar: SidebarOverrides): string | undefined {
  try {
    cssWith(sidebar);
  } catch (err) {
    return err instanceof LaunchwrightError ? err.code : String(err);
  }
  return undefined;
}

describe('sidebar colours of a theme', () => {
  it('declares every role with the dark default', () => {
    const css = cssWith();
    expect(Object.fromEntries(SIDEBAR_ROLES.map((role) => [role, valueOf(css, role)]))).toEqual(SIDEBAR_COLORS);
  });

  it('writes one value for a role that both modes share, and a light-dark pair for two values', () => {
    const css = cssWith({ light: { background: '#101820', border: '#dddddd' }, dark: { background: '#101820' } });
    expect(valueOf(css, 'background')).toBe('#101820');
    expect(valueOf(css, 'border')).toBe(`light-dark(#dddddd, ${SIDEBAR_COLORS.border})`);
  });

  it('refuses an unknown role, a value that ends the declaration and text below the contrast minimum', () => {
    expect(codeOf({ light: { brand: '#ffffff' } as never })).toBe('ui.tokens.invalid');
    expect(codeOf({ dark: { background: 'red; }' } })).toBe('ui.tokens.invalid');
    expect(codeOf({ light: { background: '#ffffff' } })).toBe('ui.tokens.contrast');
    expect(codeOf({ light: { background: 'white' } })).toBeUndefined();
  });
});
