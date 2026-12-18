// The UI elements pages of a demo console, on the React stories of `ui`.
import { stories } from '@launchwrighthq/ui/react/stories';
import { action, boolean, defineStory, text } from '@launchwrighthq/ui/stories';
import { cleanup, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory } from '../../../../src/react/index.mts';
import { exampleProps, examplePresets, uiElementPages } from '../../../../src/react/services/ui-elements.tsx';
import { fakeApi, meOf, WithConsole } from '../../../support/dom.tsx';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function Shout(props: { label: string }): ReactNode {
  return <span>{props.label}</span>;
}

function Broken(): ReactNode {
  throw new Error('no data');
}

const SHOUT = defineStory({ id: 'shout', group: 'Controls', component: Shout, controls: { label: text('Hello') }, presets: { loud: { label: 'HELLO' } } });

function renderPage(path: string, list = stories): void {
  const page = uiElementPages(list).find((p) => p.page.meta.path === path);
  if (page === undefined) throw new Error(`no UI elements page at ${path}`);
  const View = page.page.default;
  render(
    <WithConsole me={meOf([])} client={fakeApi([]).client} history={createMemoryHistory(path)}>
      <View />
    </WithConsole>,
  );
}

describe('uiElementPages', () => {
  it('gives one sidebar page per story group with no leaf and no module', () => {
    const pages = uiElementPages(stories);
    const groups = [...new Set(stories.map((s) => s.group))];
    expect(pages).toHaveLength(groups.length);
    expect(pages.map((p) => p.page.meta.nav?.group)).toEqual(groups.map(() => 'ui-elements'));
    expect(pages.every((p) => p.module === undefined && p.page.meta.permission === null)).toBe(true);
    expect(pages[0]?.page.meta.path).toBe('/ui-elements/controls');
  });

  it('gives each group page its own icon under the UI elements top entry', () => {
    const navs = uiElementPages(stories).map((p) => p.page.meta.nav);
    const icons = navs.map((nav) => nav?.icon);
    expect(icons.filter((icon, i) => icon === undefined || icons.indexOf(icon) !== i)).toEqual([]);
    expect(navs.every((nav) => nav?.parent === 'ui-elements')).toBe(true);
  });

  it('renders each story of a group at its defaults and at each preset', () => {
    renderPage('/ui-elements/controls');
    for (const story of stories.filter((s) => s.group === 'Controls')) {
      const cells = document.querySelectorAll(`[data-story="${story.id}"] figure`);
      expect([...cells].map((c) => c.getAttribute('data-preset'))).toEqual(examplePresets(story).map((p) => p ?? 'default'));
    }
  });

  it('shows a story that a new story file adds with no page change', () => {
    renderPage('/ui-elements/controls', [SHOUT]);
    const card = document.querySelector('[data-story="shout"]') as HTMLElement;
    expect(within(card).getByText('Hello')).toBeTruthy();
    expect(within(card).getByText('HELLO')).toBeTruthy();
  });

  it('keeps the other examples when one example throws', () => {
    const broken = defineStory({ id: 'broken', group: 'Controls', component: Broken });
    // React and the boundary both log the throw; the log is the expected output here.
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    renderPage('/ui-elements/controls', [broken, SHOUT]);
    expect(screen.getByRole('alert').textContent).toBe('This example failed: no data');
    expect(screen.getByText('HELLO')).toBeTruthy();
  });
});

describe('exampleProps', () => {
  it('gives a function for each action and keeps an overlay closed', () => {
    const story = defineStory({ id: 'sheet', group: 'Overlays', component: Shout, controls: { open: boolean(false), onClose: action('onClose') }, presets: { open: { open: true } } });
    const props = exampleProps(story, 'open');
    expect(props.open).toBe(false);
    expect(typeof props.onClose).toBe('function');
  });

  it('renders the overlay stories of the kit with no open dialog', () => {
    renderPage('/ui-elements/overlays');
    expect(screen.queryAllByRole('dialog')).toEqual([]);
  });
});
