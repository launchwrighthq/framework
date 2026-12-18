// jsdom: a demo build start. The demo writes the payload of the URL, and `startClient` then runs
// `load` in the browser on the recorded answers, with no server.
import { fakeClock } from '@launchwrighthq/kernel/testing';
import { defineStory, text } from '@launchwrighthq/ui/stories';
import { createComponent } from 'solid-js';
import { Dynamic } from 'solid-js/web';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type StartedDemo, startDemo } from '../../../../src/demo/services/start.mts';
import type { ElementFactory } from '../../../../src/demo/services/ui-elements.mts';
import { PAYLOAD_ID, readPayload, type StartedClient } from '../../../../src/index.mts';
import { platform, resetPlatform } from '../../../../src/services/platform.mts';
import { startClient } from '../../../../src/solid/index.mts';
import type { SolidPage } from '../../../../src/solid/index.mts';

const BASE = '/app/';
const ME = { method: 'GET', path: '/me', query: '', status: 200, body: { displayName: 'Demo Member' } };
const ROUTES = [
  { path: '/', page: 'home', locales: 'prefix' as const },
  { path: '/profile', page: 'profile', locales: 'none' as const },
];

function heading(value: string): HTMLElement {
  const h = document.createElement('h1');
  h.textContent = value;
  return h;
}

const Home = (() => heading('Home')) as unknown as SolidPage;
const Profile = ((props: { data: { displayName: string } }) => heading(props.data.displayName)) as unknown as SolidPage;
const PAGES = {
  home: { default: Home },
  profile: {
    default: Profile,
    load: async () => ((await (await fetch('/me')).json()) as { displayName: string }),
  },
};

const Badge = ((props: { children: string }) => {
  const span = document.createElement('span');
  span.className = 'badge';
  span.textContent = props.children;
  return span;
}) as unknown as SolidPage;
const STORIES = [defineStory({ id: 'badge', group: 'Content', component: Badge, controls: { children: text('New') }, presets: { sale: { children: 'Sale' } } })];
const el: ElementFactory = (type, props, ...children) =>
  typeof type === 'string' ? createComponent(Dynamic, { component: type, ...props, children }) : createComponent(type as SolidPage, props as never);

let demo: StartedDemo | undefined;
let client: StartedClient | undefined;

afterEach(() => {
  client?.dispose();
  demo?.stop();
  client = undefined;
  demo = undefined;
  resetPlatform();
  document.body.replaceChildren();
  document.title = '';
  window.history.replaceState(null, '', '/');
});

async function start(path: string): Promise<void> {
  window.history.replaceState(null, '', path);
  demo = startDemo({ fixtures: [ME], routes: ROUTES, base: BASE, apiPattern: '^/me$', uiElements: { stories: STORIES, el }, clock: fakeClock() });
  client = await startClient({ pages: { ...PAGES, ...demo.pages }, mini: false, notice: false, dev: false });
}

describe('startDemo', () => {
  it('renders a page whose load reads a recorded answer', async () => {
    await start(`${BASE}profile`);
    await vi.waitFor(() => expect(document.querySelector('h1')?.textContent).toBe('Demo Member'));
    expect(readPayload().page).toBe('profile');
  });

  it('moves a path of no route to the base path', async () => {
    await start(`${BASE}gone/away?platform=pwa`);
    expect(window.location.pathname).toBe(BASE);
    expect(window.location.search).toBe('?platform=pwa');
    await vi.waitFor(() => expect(document.querySelector('h1')?.textContent).toBe('Home'));
  });

  it('sets the platform of the query and draws the Telegram bar', async () => {
    await start(`${BASE}?platform=telegram&theme=dark`);
    expect(platform().name).toBe('telegram');
    expect(document.documentElement.dataset.lwPlatform).toBe('telegram');
    expect(document.querySelector('[data-lw-telegram-bar] button[aria-label="Back"]')).not.toBeNull();
  });

  it('names the app in the Telegram bar with the title of the document', async () => {
    document.title = 'Stories';
    await start(`${BASE}?platform=telegram`);
    expect(document.querySelector('[data-lw-telegram-bar] strong')?.textContent).toBe('Stories');
  });

  it('draws the status area for the pwa platform and no Telegram bar', async () => {
    await start(`${BASE}?platform=pwa`);
    expect(document.body.firstElementChild?.hasAttribute('data-lw-pwa-status')).toBe(true);
    expect(document.querySelector('[data-lw-telegram-bar]')).toBeNull();
  });

  it('draws no host chrome on the web', async () => {
    await start(`${BASE}?platform=web`);
    expect(document.querySelector('[data-lw-telegram-bar], [data-lw-pwa-status]')).toBeNull();
    expect(document.documentElement.style.getPropertyValue('--lw-host-top')).toBe('');
  });

  it('removes the host chrome and its offset when the demo stops', async () => {
    await start(`${BASE}?platform=pwa`);
    demo?.stop();
    expect(document.querySelector('[data-lw-pwa-status]')).toBeNull();
    expect(document.documentElement.style.getPropertyValue('--lw-host-top')).toBe('');
  });

  it('shows the banner before the page with a link to the UI elements', async () => {
    await start(BASE);
    const banner = document.querySelector('[data-lw-demo-banner]');
    expect(banner?.querySelector('a[href="/app/ui-elements"]')?.textContent).toBe('UI elements');
    expect(document.getElementById(PAYLOAD_ID)).not.toBeNull();
  });

  it('opens the UI elements page with each story at each preset', async () => {
    await start(`${BASE}ui-elements`);
    await vi.waitFor(() => expect(document.querySelector('[data-lw-ui-elements]')?.getAttribute('data-lw-ui-elements')).toBe('content'));
    expect([...document.querySelectorAll('[data-story="badge"] .badge')].map((b) => b.textContent)).toEqual(['New', 'Sale']);
  });
});
