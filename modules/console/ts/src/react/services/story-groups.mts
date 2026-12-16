// The UI elements section of a demo console: one page per story group of the kit. The paths are
// plain data, so the example adapter in Node and the demo build in the browser read the same list.
import { STORY_GROUPS } from '@launchwrighthq/ui/stories';

/** The sidebar group of the UI elements pages. Its label is `console.nav.group.ui-elements`. */
export const UI_ELEMENTS_GROUP = 'ui-elements';

/** The path of the UI elements page of `group`, such as `/ui-elements/controls`. */
export function uiElementsPath(group: string): string {
  const slug = group
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `/${UI_ELEMENTS_GROUP}/${slug === '' ? 'other' : slug}`;
}

/** The groups of `stories`: the known groups in the Kit section order, then the others in story order. */
export function storyGroups(stories: readonly { group: string }[]): string[] {
  const present = [...new Set(stories.map((s) => s.group))];
  const known: readonly string[] = STORY_GROUPS;
  return [...known.filter((g) => present.includes(g)), ...present.filter((g) => !known.includes(g))];
}
