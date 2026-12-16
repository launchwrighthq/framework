// The UI elements pages of a demo build: one page per story group of the kit, with each story at
// its defaults and at each preset, inside the app shell. The page code names no UI library: the
// demo entry passes an element factory of its kit (Solid `createComponent`, React `createElement`).
import { presetProps, type Story, STORY_GROUPS } from '@launchwrighthq/ui/stories';
import type { ClientRoute } from '../../services/document.mts';
import type { PageModule, PageProps } from '../../services/page.mts';

/** The page name of the UI elements pages in the page map. */
export const UI_ELEMENTS_PAGE = 'lw-demo/ui-elements';
/** The path of the first group, below the base. `/ui-elements/<group>` opens one group. */
export const UI_ELEMENTS_PATH = '/ui-elements';

/**
 * Makes one element: a tag name such as `section` with attributes, or a component with props.
 * Attributes use `class`, never `className`. The children come after the props.
 */
export type ElementFactory = (type: unknown, props: Record<string, unknown>, ...children: unknown[]) => unknown;

export interface UiElementGroup {
  name: string;
  /** The path segment of the group, such as `controls`. */
  slug: string;
  stories: Story[];
}

/** One render of a story: the defaults, or one preset over them. */
export interface StoryCase {
  name: string;
  props: Record<string, unknown>;
}

export function groupSlug(group: string): string {
  return group
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/** The groups of `stories`: the kit groups in sidebar order, then project groups in order of first use. */
export function uiElementGroups(stories: readonly Story[]): UiElementGroup[] {
  const byName = new Map<string, Story[]>();
  for (const story of stories) byName.set(story.group, [...(byName.get(story.group) ?? []), story]);
  const known: readonly string[] = STORY_GROUPS;
  const names = [...known.filter((g) => byName.has(g)), ...[...byName.keys()].filter((g) => !known.includes(g))];
  return names.map((name) => ({ name, slug: groupSlug(name), stories: byName.get(name) ?? [] }));
}

const noop = (): void => undefined;

/** The cases of a story: `Default`, then each preset. An action control gets a function that does nothing. */
export function storyCases(story: Story): StoryCase[] {
  const actions = Object.fromEntries(Object.entries(story.controls).flatMap(([key, control]) => (control.kind === 'action' ? [[key, noop]] : [])));
  const names: Array<string | undefined> = [undefined, ...Object.keys(story.presets)];
  return names.map((name) => ({ name: name ?? 'Default', props: { ...presetProps(story, name), ...actions } }));
}

/** The routes of the UI elements pages: the first group, and each group by its slug. */
export function uiElementRoutes(): ClientRoute[] {
  return [
    { path: UI_ELEMENTS_PATH, page: UI_ELEMENTS_PAGE, locales: 'none' },
    { path: `${UI_ELEMENTS_PATH}/:group`, page: UI_ELEMENTS_PAGE, locales: 'none' },
  ];
}

export interface UiElementsOptions {
  stories: readonly Story[];
  el: ElementFactory;
  /** The URL base path of the build. */
  base: string;
}

/** The URL of the page of `group` under `base`. */
export function groupHref(base: string, group: UiElementGroup): string {
  return `${base.replace(/\/+$/, '')}${UI_ELEMENTS_PATH}/${group.slug}`;
}

function storyCard(el: ElementFactory, story: Story): unknown {
  const component = story.render ?? story.component;
  const cases = storyCases(story).map((c) =>
    el(
      'div',
      { class: 'lw-demo-ui__case', 'data-preset': c.name, style: 'display:grid;gap:8px;min-width:0' },
      el('h3', { class: 'lw-demo-ui__preset', style: 'margin:0;font-size:12px;opacity:.7' }, c.name),
      el('div', { class: 'lw-demo-ui__stage', 'data-layout': story.layout, style: story.layout === 'fill' ? 'min-width:0' : 'display:flex;align-items:flex-start;min-width:0' }, el(component, c.props)),
    ),
  );
  return el(
    'article',
    { class: 'lw-card lw-demo-ui__story', 'data-story': story.id, style: 'display:grid;gap:12px;padding:16px;min-width:0' },
    el('h2', { style: 'margin:0;font-size:18px' }, story.title),
    ...(story.about === '' ? [] : [el('p', { style: 'margin:0;opacity:.8' }, story.about)]),
    el('div', { style: 'display:grid;gap:16px;grid-template-columns:repeat(auto-fill,minmax(min(100%,240px),1fr))' }, ...cases),
  );
}

function groupNav(opts: UiElementsOptions, groups: readonly UiElementGroup[], current: UiElementGroup | undefined): unknown {
  const links = groups.map((g) => {
    const attrs = g === current ? { 'aria-current': 'page', style: 'margin-right:12px;font-weight:600' } : { style: 'margin-right:12px' };
    return opts.el('a', { href: groupHref(opts.base, g), ...attrs }, g.name);
  });
  return opts.el('nav', { class: 'lw-demo-ui__groups', 'aria-label': 'UI element groups' }, ...links);
}

/** The group of the slug `slug`: no slug gives the first group, an unknown slug none. */
export function groupOf(groups: readonly UiElementGroup[], slug: string | undefined): UiElementGroup | undefined {
  return slug === undefined ? groups[0] : groups.find((g) => g.slug === slug);
}

/** The page of one group: `params.group` names it, and no group gives the first. */
export function uiElementsPage(opts: UiElementsOptions): PageModule {
  const groups = uiElementGroups(opts.stories);
  const page = (props: PageProps): unknown => {
    const slug = props.params.group;
    const group = groupOf(groups, slug);
    const body =
      group === undefined
        ? [opts.el('p', { role: 'alert' }, `The kit has no story group ${slug ?? ''}.`)]
        : [opts.el('h1', {}, group.name), ...group.stories.map((story) => storyCard(opts.el, story))];
    return opts.el('section', { class: 'lw-demo-ui', 'data-lw-ui-elements': group?.slug ?? '', style: 'display:grid;gap:16px' }, groupNav(opts, groups, group), ...body);
  };
  const head = (args: { params: Record<string, string> }): { title: string } => {
    const group = groupOf(groups, args.params.group);
    return { title: group === undefined ? 'UI elements' : `UI elements: ${group.name}` };
  };
  return { default: page, head };
}

/** The page map entry of the UI elements pages, for `startClient({ pages })`. */
export function uiElementsPages(opts: UiElementsOptions): Record<string, () => Promise<PageModule>> {
  const mod = uiElementsPage(opts);
  return { [UI_ELEMENTS_PAGE]: () => Promise.resolve(mod) };
}
