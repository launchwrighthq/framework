// The gallery of a Kit frame: tiles of live components with a caption each. `group:<name>` shows
// each story of a group at its defaults, and a click on a tile asks the Lab app to open the story.
// `story:<id>` shows each preset of one story side by side.
import { presetProps, type Story } from '@launchwrighthq/ui/stories';
import { type FrameMessage, KIT_SOURCE } from '../../services/kit-protocol.mts';
import type { KitMount, KitMounted } from './kit-cell.mts';

export type Gallery = { kind: 'group'; name: string } | { kind: 'story'; id: string };

/** The gallery of a `gallery` query value, or undefined for another value. */
export function galleryOf(value: string | null): Gallery | undefined {
  if (value?.startsWith('group:') === true && value.length > 6) return { kind: 'group', name: value.slice(6) };
  if (value?.startsWith('story:') === true && value.length > 6) return { kind: 'story', id: value.slice(6) };
  return undefined;
}

interface Tile {
  caption: string;
  story: Story;
  props: Record<string, unknown>;
  /** The story that a click on the tile opens. */
  opens?: string;
}

/** The tiles of a gallery: one per story of the group, or one per preset of the story. */
export function galleryTiles(stories: readonly Story[], gallery: Gallery): Tile[] {
  if (gallery.kind === 'group') {
    return stories.filter((s) => s.group === gallery.name).map((story) => ({ caption: story.title, story, props: presetProps(story, undefined), opens: story.id }));
  }
  const story = stories.find((s) => s.id === gallery.id);
  if (story === undefined) throw new Error(`The kit has no story ${gallery.id}.`);
  return [undefined, ...Object.keys(story.presets)].map((name) => ({ caption: name ?? 'default', story, props: presetProps(story, name) }));
}

function tileElement(target: HTMLElement, tile: Tile, post: (m: FrameMessage) => void): HTMLElement {
  const figure = document.createElement('figure');
  figure.className = 'lw-kit-tile';
  const stage = document.createElement('div');
  stage.className = 'lw-kit-tile__stage';
  stage.dataset.layout = tile.story.layout;
  const caption = document.createElement('figcaption');
  caption.className = 'lw-kit-tile__caption';
  caption.textContent = tile.caption;
  figure.append(stage, caption);
  if (tile.opens !== undefined) {
    const opens = tile.opens;
    const hit = document.createElement('button');
    hit.type = 'button';
    hit.className = 'lw-kit-tile__hit';
    hit.setAttribute('aria-label', `Open ${tile.caption}`);
    hit.addEventListener('click', () => post({ source: KIT_SOURCE, type: 'open', story: opens }));
    figure.append(hit);
  }
  target.append(figure);
  return stage;
}

/** Renders the gallery into `target` and reports the page height to the Lab app on each change. Returns the stop. */
export function renderGallery(args: {
  stories: readonly Story[];
  gallery: Gallery;
  target: HTMLElement;
  mount: KitMount;
  post: (m: FrameMessage) => void;
  withActions: (story: Story, props: Record<string, unknown>) => Record<string, unknown>;
  fail: (target: HTMLElement, err: unknown) => void;
}): () => void {
  args.target.classList.add('lw-kit-grid');
  const mounted: KitMounted[] = [];
  for (const tile of galleryTiles(args.stories, args.gallery)) {
    const stage = tileElement(args.target, tile, args.post);
    mounted.push(args.mount(tile.story.render ?? tile.story.component, args.withActions(tile.story, tile.props), stage, (err) => args.fail(stage, err)));
  }
  const report = (): void => args.post({ source: KIT_SOURCE, type: 'height', px: Math.ceil(document.documentElement.scrollHeight) });
  const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(report);
  observer?.observe(document.body);
  report();
  return () => {
    observer?.disconnect();
    for (const m of mounted) m.unmount();
  };
}
