// @launchwrighthq/console/react/stories: the stories of the console parts, for the Kit section of
// the Lab. No runtime export imports them.
import type { Story } from '@launchwrighthq/ui/stories';
import { type ComponentType, createElement } from 'react';
import { chartStories } from './chart-stories.mts';
import { gridStories } from './grid-stories.mts';
import { PageStage } from './page-samples.mts';
import { pageStories } from './page-stories.mts';

/** The story in the page box of the console. A page story picks its own box. */
function onPage(story: Story): Story {
  const view = (story.render ?? story.component) as ComponentType<Record<string, unknown>>;
  const render = (props: Record<string, unknown>) => createElement(PageStage, null, createElement(view, props));
  return { ...story, render };
}

export const stories: readonly Story[] = [...[...chartStories, ...gridStories].map(onPage), ...pageStories];
