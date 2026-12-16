import { action, defineStory, select, type Story, text } from '@launchwrighthq/ui/stories';
import { describe, expect, it } from 'vitest';
import { groupHref, groupOf, storyCases, UI_ELEMENTS_PAGE, uiElementGroups, uiElementRoutes, uiElementsPage } from '../../../../src/demo/services/ui-elements.mts';

const Button = (): null => null;
const Badge = (): null => null;

const button = defineStory({
  id: 'button',
  group: 'Controls',
  component: Button,
  controls: { variant: select(['primary', 'danger'], 'primary'), children: text('Save'), onClick: action('onClick') },
  presets: { danger: { variant: 'danger', children: 'Delete' } },
});
const badge = defineStory({ id: 'badge', group: 'Content', component: Badge, controls: { children: text('New') } });
const own = defineStory({ id: 'plan-card', group: 'Pricing Cards', component: Badge });

describe('uiElementGroups', () => {
  it('orders the kit groups first and project groups after them', () => {
    const groups = uiElementGroups([own, badge, button]);
    expect(groups.map((g) => [g.name, g.slug, g.stories.map((s) => s.id)])).toEqual([
      ['Controls', 'controls', ['button']],
      ['Content', 'content', ['badge']],
      ['Pricing Cards', 'pricing-cards', ['plan-card']],
    ]);
  });
});

describe('storyCases', () => {
  it('gives the defaults first and then each preset', () => {
    const cases = storyCases(button as Story);
    expect(cases.map((c) => [c.name, c.props.variant, c.props.children])).toEqual([
      ['Default', 'primary', 'Save'],
      ['danger', 'danger', 'Delete'],
    ]);
  });

  it('gives each action control a function', () => {
    for (const c of storyCases(button as Story)) expect(c.props.onClick).toBeTypeOf('function');
  });
});

describe('uiElementRoutes', () => {
  it('routes the first group and each group by slug', () => {
    expect(uiElementRoutes()).toEqual([
      { path: '/ui-elements', page: UI_ELEMENTS_PAGE, locales: 'none' },
      { path: '/ui-elements/:group', page: UI_ELEMENTS_PAGE, locales: 'none' },
    ]);
  });
});

describe('groupHref', () => {
  it('puts the group path under the base path', () => {
    const [controls] = uiElementGroups([button]);
    expect(controls && groupHref('/framework/examples/client/app/', controls)).toBe('/framework/examples/client/app/ui-elements/controls');
  });
});

describe('groupOf', () => {
  it('gives the first group for no slug and none for an unknown slug', () => {
    const groups = uiElementGroups([button, badge]);
    expect(groupOf(groups, undefined)?.name).toBe('Controls');
    expect(groupOf(groups, 'content')?.name).toBe('Content');
    expect(groupOf(groups, 'charts')).toBeUndefined();
  });
});

describe('uiElementsPage', () => {
  it('titles the page with the group of the params', () => {
    const page = uiElementsPage({ stories: [button, badge], el: () => null, base: '/' });
    const head = (params: Record<string, string>): unknown => page.head?.({ data: undefined, t: (k: string) => k, locale: 'en', params, query: {}, url: new URL('http://x/') });
    expect(head({ group: 'content' })).toEqual({ title: 'UI elements: Content' });
    expect(head({})).toEqual({ title: 'UI elements: Controls' });
  });
});
