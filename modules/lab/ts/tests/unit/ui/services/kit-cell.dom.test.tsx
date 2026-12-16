import { action, defineStory, select, text } from '@launchwrighthq/ui/stories';
import { afterEach, describe, expect, it } from 'vitest';
import { type FrameMessage, KIT_SOURCE } from '../../../../src/services/kit-protocol.mts';
import type { CellClient } from '../../../../src/ui/services/cell.mts';
import { argsText, type KitMount, startKitCell } from '../../../../src/ui/services/kit-cell.mts';

const Button = (): null => null;
const Badge = (): null => null;
const STORIES = [
  defineStory({
    id: 'button',
    group: 'Controls',
    component: Button,
    controls: { variant: select(['primary', 'danger'], 'primary'), children: text('Save'), onClick: action('onClick') },
    presets: { danger: { variant: 'danger', children: 'Delete' } },
  }),
  defineStory({ id: 'badge', group: 'Content', component: Badge, controls: { children: text('New') } }),
];

interface Mounted {
  component: unknown;
  props: Array<Record<string, unknown>>;
  unmounted: boolean;
}

function fakeClient(): CellClient & { platforms: string[] } {
  const platforms: string[] = [];
  const web = { name: 'web' } as unknown as CellClient['webPlatform'];
  return {
    platforms,
    webPlatform: web,
    pwaPlatform: web,
    createTelegramPlatform: () => web as never,
    applyTelegramTheme: () => 'light',
    setPlatform: (p) => void platforms.push(p.name),
    fakeTransport: () => ({ fetch: async () => new Response('{}') }) as never,
  };
}

const stops: Array<() => void> = [];

function start(search: string, stories = STORIES): { posts: FrameMessage[]; mounts: Mounted[] } {
  const posts: FrameMessage[] = [];
  const mounts: Mounted[] = [];
  const mount: KitMount = (component, props) => {
    const m: Mounted = { component, props: [props], unmounted: false };
    mounts.push(m);
    return { update: (next) => void m.props.push(next), unmount: () => void (m.unmounted = true) };
  };
  stops.push(startKitCell({ client: fakeClient(), kit: 'react', stories, mount, search, post: (m) => void posts.push(m) }));
  return { posts, mounts };
}

function send(story: string, props: Record<string, unknown>): void {
  window.dispatchEvent(new MessageEvent('message', { origin: window.location.origin, data: { source: KIT_SOURCE, type: 'render', story, props } }));
}

afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  document.body.replaceChildren();
  document.body.removeAttribute('style');
  for (const key of ['labReady', 'labError', 'labPlatform']) delete document.documentElement.dataset[key];
});

describe('startKitCell', () => {
  it('sends the story list of its kit with no faults first', () => {
    const { posts } = start('');
    expect(posts[0]).toMatchObject({ type: 'catalogue', kit: 'react', faults: [] });
    expect(posts[0]?.type === 'catalogue' && posts[0].stories.map((s) => s.id)).toEqual(['button', 'badge']);
  });

  it('renders the story of the query with its props and sets the theme of the query', () => {
    const { mounts } = start('?story=button&theme=dark&props=%7B%22variant%22%3A%22danger%22%7D');
    expect(mounts[0]?.component).toBe(Button);
    expect(mounts[0]?.props[0]).toMatchObject({ variant: 'danger' });
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(document.documentElement.dataset.labReady).toBe('true');
  });

  it('gives a story opened alone the defaults of its controls', () => {
    const { mounts } = start('?story=button');
    expect(mounts[0]?.props[0]).toMatchObject({ variant: 'primary', children: 'Save' });
  });

  it('gives a story the props of the preset of the query', () => {
    const { mounts } = start('?story=button&preset=danger');
    expect(mounts[0]?.props[0]).toMatchObject({ variant: 'danger', children: 'Delete' });
  });

  it('puts the props of the query over the preset', () => {
    const { mounts } = start('?story=button&preset=danger&props=%7B%22children%22%3A%22Drop%22%7D');
    expect(mounts[0]?.props[0]).toMatchObject({ variant: 'danger', children: 'Drop' });
  });

  it('shows an error for a preset that the story does not have', () => {
    start('?story=button&preset=ghost');
    expect(document.documentElement.dataset.labError).toContain('The react kit story button has no preset ghost.');
  });

  it('renders the query alone when the posts go to the frame window itself', () => {
    const mounts: unknown[] = [];
    const mount: KitMount = (component) => {
      mounts.push(component);
      return { update: () => undefined, unmount: () => undefined };
    };
    stops.push(startKitCell({ client: fakeClient(), kit: 'react', stories: STORIES, mount, search: '?story=badge' }));
    expect(mounts).toEqual([Badge]);
    expect(document.documentElement.dataset.labReady).toBe('true');
  });

  it('gives a props message to the mounted story with no new mount', () => {
    const { mounts } = start('?story=button');
    send('button', { variant: 'primary', children: 'Go' });
    expect(mounts).toHaveLength(1);
    expect(mounts[0]?.props[1]).toMatchObject({ children: 'Go' });
  });

  it('unmounts the old story when a message names another story', () => {
    const { mounts } = start('?story=button');
    send('badge', { children: 'Beta' });
    expect(mounts.map((m) => [m.component, m.unmounted])).toEqual([
      [Button, true],
      [Badge, false],
    ]);
  });

  it('logs each call of an action prop to the Lab app', () => {
    const { mounts, posts } = start('?story=button');
    const onClick = mounts[0]?.props[0]?.onClick as (...args: unknown[]) => void;
    onClick({ id: 7 });
    expect(posts.at(-1)).toEqual({ source: KIT_SOURCE, type: 'action', story: 'button', name: 'onClick', args: '{"id":7}' });
  });

  it('shows an error for a story that the kit does not have and tells the Lab app', () => {
    const { posts } = start('?story=chart');
    expect(document.documentElement.dataset.labError).toContain('The react kit has no story chart.');
    expect(posts.at(-1)).toMatchObject({ type: 'error' });
  });

  it('posts the stage height with the body padding for a single story', () => {
    // jsdom does no layout, so the stage gives a fixed box; a docs page sizes its iframe from this value.
    const stage = document.createElement('div');
    stage.id = 'lab-cell';
    stage.getBoundingClientRect = () => ({ width: 320, height: 300.4 }) as DOMRect;
    document.body.append(stage);
    document.body.style.padding = '40px';
    const { posts } = start('?story=button&preset=danger');
    expect(posts.filter((m) => m.type === 'height')).toEqual([{ source: KIT_SOURCE, type: 'height', px: 381 }]);
  });

  it('reports a repeated story id in the faults of the list', () => {
    const { posts } = start('', [...STORIES, STORIES[0]!]);
    expect(posts[0]?.type === 'catalogue' && posts[0].faults).toEqual(['button: the id button repeats']);
  });
});

describe('argsText', () => {
  it('writes an event by its type and a value as JSON', () => {
    expect(argsText([new Event('click'), 'a', 2])).toBe('[click event], "a", 2');
  });
});
