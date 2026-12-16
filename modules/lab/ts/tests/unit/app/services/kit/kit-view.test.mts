import type { StoryEntry } from '@launchwrighthq/ui/stories';
import { describe, expect, it } from 'vitest';
import { type Catalogues, kitFor, navEntries, navGroups, storyOf } from '../../../../../src/app/services/kit/kit-view.mts';

function entry(id: string, group: string, title = id): StoryEntry {
  return { id, group, title, name: title, about: '', layout: 'centered', controls: {}, presets: {} };
}

const catalogues: Catalogues = {
  solid: { stories: [entry('button', 'Controls', 'Button'), entry('save-bar', 'Project', 'Save bar')], faults: [] },
  react: { stories: [entry('button', 'Controls', 'Button'), entry('dialog', 'Overlays', 'Dialog'), entry('avatar', 'Content', 'Avatar')], faults: [] },
};

describe('navEntries', () => {
  it('gives one entry per story id with every kit that has it, Solid first', () => {
    expect(navEntries(catalogues).map((e) => [e.id, e.kits])).toEqual([
      ['button', ['solid', 'react']],
      ['save-bar', ['solid']],
      ['dialog', ['react']],
      ['avatar', ['react']],
    ]);
  });
});

describe('navGroups', () => {
  it('orders the kit groups first and a project group after them', () => {
    expect(navGroups(navEntries(catalogues)).map((g) => g.name)).toEqual(['Controls', 'Overlays', 'Content', 'Project']);
  });

  it('keeps the entries whose title, group or id holds the search, ignoring case', () => {
    expect(navGroups(navEntries(catalogues), 'DIAL').flatMap((g) => g.entries.map((e) => e.id))).toEqual(['dialog']);
    expect(navGroups(navEntries(catalogues), 'project').flatMap((g) => g.entries.map((e) => e.id))).toEqual(['save-bar']);
  });
});

describe('kitFor', () => {
  it('opens the asked kit when it has the story and the first kit otherwise', () => {
    expect(kitFor({ kits: ['solid', 'react'] }, 'react')).toBe('react');
    expect(kitFor({ kits: ['react'] }, 'solid')).toBe('react');
    expect(kitFor({ kits: ['solid', 'react'] }, undefined)).toBe('solid');
  });
});

describe('storyOf', () => {
  it('finds the story of a kit and gives undefined for a kit without it', () => {
    expect(storyOf(catalogues, 'react', 'dialog')?.title).toBe('Dialog');
    expect(storyOf(catalogues, 'solid', 'dialog')).toBeUndefined();
  });
});
