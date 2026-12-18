// jsdom: the UI elements pages over the real stories of the Solid kit, with the element factory
// that the Solid demo entry passes.
import { stories } from '@launchwrighthq/ui/solid/stories';
import { createComponent } from 'solid-js';
import { Dynamic, render } from 'solid-js/web';
import { afterEach, describe, expect, it } from 'vitest';
import { type ElementFactory, storyCases, uiElementGroups, uiElementsPage } from '../../../../src/demo/services/ui-elements.mts';

const el: ElementFactory = (type, props, ...children) =>
  typeof type === 'string' ? createComponent(Dynamic, { component: type, ...props, children }) : createComponent(type as (p: unknown) => never, props);

const disposers: Array<() => void> = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  document.body.replaceChildren();
});

function renderGroup(slug: string): HTMLElement {
  const page = uiElementsPage({ stories, el, base: '/app/' });
  const host = document.body.appendChild(document.createElement('div'));
  const Page = page.default as (props: unknown) => never;
  disposers.push(render(() => createComponent(Page, { params: { group: slug }, data: undefined, locale: 'en', query: {}, path: `/app/ui-elements/${slug}`, t: (k: string) => k }), host));
  return host;
}

describe('uiElementsPage', () => {
  it('renders each Solid story at its defaults and each preset', () => {
    const groups = uiElementGroups(stories);
    expect(groups.map((g) => g.name)).toEqual(expect.arrayContaining(['Controls', 'Inputs', 'Overlays', 'Content', 'Navigation', 'Feedback']));
    for (const group of groups) {
      const host = renderGroup(group.slug);
      expect(host.querySelector('h1')?.textContent).toBe(group.name);
      for (const story of group.stories) {
        const card = host.querySelector(`[data-story="${story.id}"]`);
        const shown = [...(card?.querySelectorAll('.lw-demo-ui__case') ?? [])].map((c) => c.getAttribute('data-preset'));
        expect(shown, `${group.name} / ${story.id}`).toEqual(storyCases(story).map((c) => c.name));
        expect(card?.querySelectorAll('.lw-demo-ui__stage:empty').length, `${story.id} renders in each case`).toBe(0);
      }
    }
  });

  it('links each group and marks the current one', () => {
    const host = renderGroup('inputs');
    const current = host.querySelector('nav a[aria-current="page"]');
    expect(current?.getAttribute('href')).toBe('/app/ui-elements/inputs');
    expect(host.querySelectorAll('nav a').length).toBe(uiElementGroups(stories).length);
  });

  it('wraps the group links and scrolls a wide story inside its stage', () => {
    const host = renderGroup('navigation');
    const nav = host.querySelector<HTMLElement>('nav.lw-demo-ui__groups');
    expect([nav?.style.display, nav?.style.flexWrap]).toEqual(['flex', 'wrap']);
    const stages = [...host.querySelectorAll<HTMLElement>('.lw-demo-ui__stage')];
    expect(stages.length).toBeGreaterThan(0);
    expect(stages.every((s) => s.style.overflowX === 'auto' && s.style.maxWidth === '100%')).toBe(true);
  });

  it('says so for an unknown group', () => {
    const host = renderGroup('charts');
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('The kit has no story group charts.');
  });
});
