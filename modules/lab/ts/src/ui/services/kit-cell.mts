// The browser side of a Kit frame `<base>~kit`. It applies the switcher values like a `ui` cell,
// sends the stories of its kit to the Lab app, renders the story of the query, and renders again on
// each props message of the Lab app, with no reload. A static build has no Lab app: the messages
// then go to the frame window itself, and the frame renders from its query alone. Both modes post
// the content height, so a parent page, such as a docs page, sizes its iframe.
import { checkStories, type Story, storyDefaults, storyEntry } from '@launchwrighthq/ui/stories';
import { type AppMessage, type FrameMessage, isAppMessage, KIT_SOURCE, type UiKitName } from '../../services/kit-protocol.mts';
import { type CellClient, cellQuery, fail, platformOf } from './cell.mts';
import { galleryOf, renderGallery } from './kit-gallery.mts';
import { stageHeight, watchHeight } from './kit-height.mts';

/** A mounted story: `update` gives it new props, `unmount` removes it. */
export interface KitMounted {
  update(props: Record<string, unknown>): void;
  unmount(): void;
}

export type KitMount = (component: unknown, props: Record<string, unknown>, target: HTMLElement, fail: (err: unknown) => void) => KitMounted;

export interface KitCellArgs {
  client: CellClient;
  kit: UiKitName;
  stories: readonly Story[];
  mount: KitMount;
  search: string;
  /** Default: the parent window. */
  post?: (message: FrameMessage) => void;
}

/** A short text of the arguments of a callback, for the action log. */
export function argsText(args: readonly unknown[]): string {
  return args
    .map((a) => {
      if (typeof Event !== 'undefined' && a instanceof Event) return `[${a.type} event]`;
      if (typeof a === 'function') return '[function]';
      try {
        return JSON.stringify(a) ?? String(a);
      } catch (err) {
        if (err instanceof TypeError) return `[${typeof a}]`;
        throw err;
      }
    })
    .join(', ');
}

/** The props of the panel over the control defaults, with a logging function for each action control. */
export function withActions(story: Story, props: Record<string, unknown>, post: (message: FrameMessage) => void): Record<string, unknown> {
  const out = { ...storyDefaults(story), ...props };
  for (const [key, control] of Object.entries(story.controls)) {
    if (control.kind !== 'action') continue;
    out[key] = (...args: unknown[]) => post({ source: KIT_SOURCE, type: 'action', story: story.id, name: control.name, args: argsText(args) });
  }
  return out;
}

function propsOf(raw: string | null): Record<string, unknown> {
  const value: unknown = raw === null ? {} : JSON.parse(raw);
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** The props of the query of a single story: preset `preset` with `props` over it. */
export function queryProps(story: Story, kit: UiKitName, q: URLSearchParams): Record<string, unknown> {
  const preset = q.get('preset');
  if (preset !== null && preset !== '' && !Object.hasOwn(story.presets, preset)) throw new Error(`The ${kit} kit story ${story.id} has no preset ${preset}.`);
  return { ...(preset === null || preset === '' ? {} : story.presets[preset]), ...propsOf(q.get('props')) };
}

/** Starts the frame and returns its stop. `<html>` gets `data-lab-ready` after the first render, or `data-lab-error`. */
export function startKitCell(args: KitCellArgs): () => void {
  const post = args.post ?? ((message: FrameMessage) => window.parent.postMessage(message, location.origin));
  const query = cellQuery(args.search);
  const q = new URLSearchParams(args.search);
  const html = document.documentElement;
  const target = document.getElementById('lab-cell') ?? document.body;
  html.lang = query.locale;
  html.setAttribute('data-theme', query.theme);
  html.style.colorScheme = query.theme;
  sessionStorage.removeItem('lw-kit-reloads');
  const faults = checkStories(args.stories).map((f) => `${f.id}: ${f.message}`);
  post({ source: KIT_SOURCE, type: 'catalogue', kit: args.kit, stories: args.stories.map(storyEntry), faults });
  let current: { story: Story; mounted: KitMounted } | undefined;
  let stopLayout: (() => void) | undefined;

  const storyOf = (id: string): Story => {
    const story = args.stories.find((s) => s.id === id);
    if (story === undefined) throw new Error(`The ${args.kit} kit has no story ${id}.`);
    return story;
  };

  const show = (id: string, props: Record<string, unknown>): void => {
    const story = storyOf(id);
    const full = withActions(story, props, post);
    if (current?.story === story) current.mounted.update(full);
    else {
      html.dataset.kitLayout = story.layout;
      current?.mounted.unmount();
      target.replaceChildren();
      current = { story, mounted: args.mount(story.render ?? story.component, full, target, (err) => fail(target, err)) };
    }
    post({ source: KIT_SOURCE, type: 'rendered', story: id });
  };

  const run = (step: () => void): void => {
    try {
      step();
    } catch (err) {
      fail(target, err);
      post({ source: KIT_SOURCE, type: 'error', message: html.dataset.labError ?? String(err) });
    }
  };

  run(() => {
    const platform = platformOf(args.client, query);
    args.client.setPlatform(platform);
    html.dataset.labPlatform = platform.name;
    const gallery = galleryOf(q.get('gallery'));
    html.dataset.kitMode = gallery === undefined ? 'single' : 'gallery';
    if (gallery !== undefined) {
      stopLayout = renderGallery({ stories: args.stories, gallery, target, mount: args.mount, post, withActions: (s, p) => withActions(s, p, post), fail });
    }
    const first = q.get('story');
    if (gallery === undefined && first !== null) show(first, queryProps(storyOf(first), args.kit, q));
    if (gallery === undefined) stopLayout = watchHeight(target, () => stageHeight(target), post);
    if (html.dataset.labError === undefined) html.dataset.labReady = 'true';
  });

  const onMessage = (event: MessageEvent<unknown>): void => {
    if (event.origin !== location.origin || !isAppMessage(event.data)) return;
    const message: AppMessage = event.data;
    run(() => show(message.story, message.props));
  };
  window.addEventListener('message', onMessage);
  return () => {
    window.removeEventListener('message', onMessage);
    stopLayout?.();
  };
}
