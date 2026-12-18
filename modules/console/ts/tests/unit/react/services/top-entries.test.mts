import { describe, expect, it } from 'vitest';
import { CONSOLE_TOP_ENTRIES, EN, isConsoleIcon, lucideName, TOP_GROUPS, topEntry } from '../../../../src/react/index.mts';

/** The most top entries that fit a 900 px sidebar with no scroll. */
const MAX_TOP_ENTRIES = 14;

describe('CONSOLE_TOP_ENTRIES', () => {
  it('fits the sidebar with one icon per entry', () => {
    expect(CONSOLE_TOP_ENTRIES.length).toBeLessThanOrEqual(MAX_TOP_ENTRIES);
    const icons = CONSOLE_TOP_ENTRIES.map((e) => lucideName(e.icon));
    expect(icons.filter((icon, i) => icons.indexOf(icon) !== i)).toEqual([]);
    expect(CONSOLE_TOP_ENTRIES.filter((e) => !isConsoleIcon(e.icon))).toEqual([]);
  });

  it('puts each page under one entry of a known group with an English label', () => {
    const paths = CONSOLE_TOP_ENTRIES.flatMap((e) => e.pages.map((p) => p.path));
    expect(paths.filter((path, i) => paths.indexOf(path) !== i)).toEqual([]);
    expect(CONSOLE_TOP_ENTRIES.filter((e) => !(TOP_GROUPS as readonly string[]).includes(e.group)).map((e) => e.id)).toEqual([]);
    const keys = CONSOLE_TOP_ENTRIES.flatMap((e) => [e.label, ...e.pages.map((p) => p.tab)]);
    expect(keys.filter((key) => EN[key] === undefined)).toEqual([]);
  });

  it('finds an entry by id and gives nothing for a product label', () => {
    expect(topEntry('admins')?.pages.map((p) => p.path)).toEqual(['/admins', '/roles']);
    expect(topEntry('Reports')).toBeUndefined();
  });
});
