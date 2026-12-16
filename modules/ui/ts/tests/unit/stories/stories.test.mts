// The Kit section stories of both kits: every visual component has a story, the two kits list the
// same stories, and checkStories finds each fault of a story list.
import { describe, expect, it } from 'vitest';
import * as reactKit from '../../../src/react/index.mts';
import { stories as reactStories } from '../../../src/react/services/stories/index.mts';
import * as solidKit from '../../../src/solid/index.mts';
import { stories as solidStories } from '../../../src/solid/services/stories/index.mts';
import { action, boolean, checkStories, defineStory, number, presetProps, select, type Story, text } from '../../../src/stories/index.mts';

/** The capitalised exports that draw nothing of their own: providers and contexts. */
const NOT_VISUAL = new Set(['KitProvider', 'FactsProvider', 'CardFrameContext']);

function components(kit: Record<string, unknown>): string[] {
  return Object.entries(kit)
    .filter(([name, value]) => /^[A-Z][a-z]/.test(name) && typeof value === 'function' && !NOT_VISUAL.has(name))
    .map(([name]) => name)
    .sort();
}

function shape(stories: readonly Story[]): string[] {
  return stories.map((s) => `${s.group}/${s.id}`).sort();
}

const kits: Array<[string, Record<string, unknown>, readonly Story[]]> = [
  ['react', reactKit, reactStories],
  ['solid', solidKit, solidStories],
];

describe.each(kits)('%s kit stories', (_kit, kit, stories) => {
  it('pass every check of checkStories', () => {
    expect(checkStories(stories)).toEqual([]);
  });

  it('give each visual component export a story', () => {
    const covered = new Set(stories.map((s) => s.component));
    const missing = components(kit).filter((name) => !covered.has(kit[name]));
    expect(missing).toEqual([]);
  });
});

describe('kit story parity', () => {
  it('lists the same ids in the same groups in both kits', () => {
    expect(shape(solidStories)).toEqual(shape(reactStories));
  });
});

describe('defineStory', () => {
  it('fills the title, the name and the empty parts from the id', () => {
    const story = defineStory({ id: 'confirm-dialog', group: 'Overlays', component: 'C' });
    expect(story).toEqual({ id: 'confirm-dialog', group: 'Overlays', title: 'Confirm Dialog', name: 'ConfirmDialog', component: 'C', render: undefined, about: '', from: undefined, layout: 'centered', controls: {}, presets: {} });
  });

  it('keeps a given title and name', () => {
    const story = defineStory({ id: 'qr-code', group: 'Content', title: 'QR code', name: 'QrCode', component: 'C' });
    expect([story.title, story.name]).toEqual(['QR code', 'QrCode']);
  });
});

describe('presetProps', () => {
  const story = defineStory({
    id: 'button',
    group: 'Controls',
    component: 'C',
    controls: { children: text('Save'), loading: boolean(false), onClick: action('onClick') },
    presets: { loading: { loading: true } },
  });

  it('gives the control defaults without an action when no preset is named', () => {
    expect(presetProps(story, undefined)).toEqual({ children: 'Save', loading: false });
  });

  it('puts the named preset over the control defaults', () => {
    expect(presetProps(story, 'loading')).toEqual({ children: 'Save', loading: true });
  });
});

describe('checkStories', () => {
  const base = { group: 'Controls', component: 'C' };

  it('reports an id that is not a slug', () => {
    expect(checkStories([defineStory({ ...base, id: 'Confirm Dialog' })])).toEqual([{ id: 'Confirm Dialog', message: 'the id "Confirm Dialog" is not a slug' }]);
  });

  it('reports an id that repeats in one kit', () => {
    expect(checkStories([defineStory({ ...base, id: 'button' }), defineStory({ ...base, id: 'button' })])).toEqual([{ id: 'button', message: 'the id button repeats' }]);
  });

  it('reports a group of only spaces', () => {
    expect(checkStories([defineStory({ ...base, id: 'button', group: '  ' })])).toEqual([{ id: 'button', message: 'the group is empty' }]);
  });

  it('reports a select default outside its options', () => {
    const story = defineStory({ ...base, id: 'button', controls: { size: select(['sm', 'md'], 'xl') } });
    expect(checkStories([story])).toEqual([{ id: 'button', message: 'the default of size is not one of sm, md' }]);
  });

  it('reports a preset value that does not fit its control', () => {
    const story = defineStory({ ...base, id: 'button', controls: { loading: boolean(false) }, presets: { busy: { loading: 'yes' } } });
    expect(checkStories([story])).toEqual([{ id: 'button', message: 'preset busy: loading is not true or false' }]);
  });

  it('reports a number above the maximum of its control', () => {
    const story = defineStory({ ...base, id: 'pager', controls: { pages: number(12, { max: 10 }) } });
    expect(checkStories([story])).toEqual([{ id: 'pager', message: 'the default of pages is above the maximum 10' }]);
  });
});
