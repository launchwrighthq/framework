// The Kit section stories of both kits: every visual component has a story, the two kits list the
// same stories, and checkStories finds each fault of a story list.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as reactKit from '../../../src/react/index.mts';
import { stories as reactStories } from '../../../src/react/services/stories/index.mts';
import * as solidKit from '../../../src/solid/index.mts';
import { stories as solidStories } from '../../../src/solid/services/stories/index.mts';
import { action, boolean, checkStories, defineStory, number, presetProps, select, type Story, text } from '../../../src/stories/index.mts';

/** The allow list of the function exports with no story, such as providers. It only shrinks. */
const ALLOW_LIST = new URL('../../../../../../tools/fixtures/kit-stories/allowed.txt', import.meta.url);

/** The names of `kit` in the allow list. */
function notVisual(kitName: string): string[] {
  return readFileSync(ALLOW_LIST, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '' && !line.startsWith('#'))
    .map((line) => line.trim().split(/\s+/))
    .filter(([kit]) => kit === kitName)
    .map(([, name]) => name ?? '');
}

/** The capitalised function exports of a kit: the components and the providers. */
function exportedFunctions(kit: Record<string, unknown>): string[] {
  return Object.entries(kit)
    .filter(([name, value]) => /^[A-Z][a-z]/.test(name) && typeof value === 'function')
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

describe.each(kits)('%s kit stories', (kitName, kit, stories) => {
  const covered = new Set(stories.flatMap((s) => [s.component, ...(s.parts ?? [])]));

  it('pass every check of checkStories', () => {
    expect(checkStories(stories)).toEqual([]);
  });

  it('give each visual component export a story', () => {
    const allowed = new Set(notVisual(kitName));
    const missing = exportedFunctions(kit).filter((name) => !allowed.has(name) && !covered.has(kit[name]));
    expect(missing).toEqual([]);
  });

  it('keep no stale name in the allow list', () => {
    const exported = new Set(exportedFunctions(kit));
    const stale = notVisual(kitName).filter((name) => !exported.has(name) || covered.has(kit[name]));
    expect(stale).toEqual([]);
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
    expect(story).toEqual({ id: 'confirm-dialog', group: 'Overlays', title: 'Confirm Dialog', name: 'ConfirmDialog', component: 'C', parts: [], render: undefined, about: '', from: undefined, layout: 'centered', controls: {}, presets: {} });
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
