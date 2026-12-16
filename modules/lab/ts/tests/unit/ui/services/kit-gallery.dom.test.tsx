import { defineStory, select, text } from '@launchwrighthq/ui/stories';
import { afterEach, describe, expect, it } from 'vitest';
import { type FrameMessage, KIT_SOURCE } from '../../../../src/services/kit-protocol.mts';
import type { KitMount } from '../../../../src/ui/services/kit-cell.mts';
import { galleryOf, galleryTiles, renderGallery } from '../../../../src/ui/services/kit-gallery.mts';

const Button = (): null => null;
const Badge = (): null => null;
const STORIES = [
  defineStory({ id: 'button', group: 'Controls', component: Button, controls: { variant: select(['primary', 'danger'], 'primary'), children: text('Save') }, presets: { danger: { variant: 'danger' } } }),
  defineStory({ id: 'toggle', group: 'Controls', component: Button, controls: {} }),
  defineStory({ id: 'badge', group: 'Content', component: Badge, controls: { children: text('New') } }),
];

const stops: Array<() => void> = [];

afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  document.body.replaceChildren();
});

function render(gallery: string): { posts: FrameMessage[]; mounts: Array<Record<string, unknown>>; target: HTMLElement } {
  const target = document.createElement('div');
  document.body.append(target);
  const posts: FrameMessage[] = [];
  const mounts: Array<Record<string, unknown>> = [];
  const mount: KitMount = (_c, props) => {
    mounts.push(props);
    return { update: () => undefined, unmount: () => undefined };
  };
  const found = galleryOf(gallery);
  if (found === undefined) throw new Error(`no gallery ${gallery}`);
  stops.push(renderGallery({ stories: STORIES, gallery: found, target, mount, post: (m) => void posts.push(m), withActions: (_s, p) => p, fail: () => undefined }));
  return { posts, mounts, target };
}

describe('galleryOf', () => {
  it('reads a group or a story gallery and refuses any other value', () => {
    expect(galleryOf('group:Controls')).toEqual({ kind: 'group', name: 'Controls' });
    expect(galleryOf('story:button')).toEqual({ kind: 'story', id: 'button' });
    expect(galleryOf('group:')).toBeUndefined();
    expect(galleryOf(null)).toBeUndefined();
  });
});

describe('galleryTiles', () => {
  it('gives one tile per story of the group and one tile per preset of a story', () => {
    expect(galleryTiles(STORIES, { kind: 'group', name: 'Controls' }).map((t) => t.caption)).toEqual(['Button', 'Toggle']);
    expect(galleryTiles(STORIES, { kind: 'story', id: 'button' }).map((t) => [t.caption, t.props.variant])).toEqual([
      ['default', 'primary'],
      ['danger', 'danger'],
    ]);
  });
});

describe('renderGallery', () => {
  it('mounts each tile with its props under a caption and reports the page height', () => {
    const { posts, mounts, target } = render('story:button');
    expect([...target.querySelectorAll('figcaption')].map((c) => c.textContent)).toEqual(['default', 'danger']);
    expect(mounts.map((p) => p.variant)).toEqual(['primary', 'danger']);
    expect(posts.some((m) => m.type === 'height')).toBe(true);
  });

  it('asks the Lab app to open the story of a clicked group tile', () => {
    const { posts, target } = render('group:Controls');
    target.querySelector<HTMLButtonElement>('button[aria-label="Open Toggle"]')!.click();
    expect(posts.at(-1)).toEqual({ source: KIT_SOURCE, type: 'open', story: 'toggle' });
  });
});
