// The UI elements pages of a demo console. Each page shows one story group of the kit: a card per
// story, with the component at its defaults and at each preset. The pages read the stories, so a
// new story shows with no page change. An overlay story renders closed: its trigger opens it.
import { Card } from '@launchwrighthq/ui/react';
import { presetProps, type Story } from '@launchwrighthq/ui/stories';
import { Component, type ComponentType, createElement, type ReactNode } from 'react';
import { errorText } from './client.mts';
import { useConsole } from './context.tsx';
import type { ConsoleIconName } from './icons.tsx';
import { consolePage, type PageEntry } from './page.mts';
import { storyGroups, UI_ELEMENTS_GROUP, uiElementsPath } from './story-groups.mts';

/** Shows the failure of one example in its cell, so the other examples of the page stay. */
class ExampleBoundary extends Component<{ id: string; failed: (message: string) => string; children: ReactNode }, { error: string | null }> {
  override state: { error: string | null } = { error: null };

  static getDerivedStateFromError(error: unknown): { error: string } {
    return { error: errorText(error) };
  }

  override componentDidCatch(error: unknown): void {
    console.error('console.elements.failed', { story: this.props.id, error });
  }

  override render(): ReactNode {
    return this.state.error === null ? this.props.children : <p role="alert">{this.props.failed(this.state.error)}</p>;
  }
}

/** The props of one example: the preset over the defaults, a function for each action, and an overlay closed. */
export function exampleProps(story: Story, preset: string | undefined): Record<string, unknown> {
  const props = presetProps(story, preset);
  for (const [key, control] of Object.entries(story.controls)) {
    if (control.kind === 'action') props[key] = () => undefined;
  }
  if (story.controls.open?.kind === 'boolean') props.open = false;
  return props;
}

/** The preset names of `story`, the defaults first as `undefined`. */
export function examplePresets(story: Story): Array<string | undefined> {
  return [undefined, ...Object.keys(story.presets)];
}

function StoryCard({ story }: { story: Story }): ReactNode {
  const { t } = useConsole();
  const view = (story.render ?? story.component) as ComponentType<Record<string, unknown>>;
  return (
    <Card title={story.title} {...(story.about === '' ? {} : { description: story.about })}>
      <div className="lw-console-elements-presets" data-story={story.id}>
        {examplePresets(story).map((preset) => (
          <figure key={preset ?? ''} className="lw-console-elements-preset" data-preset={preset ?? 'default'} data-layout={story.layout}>
            <figcaption>{preset ?? t('console.elements.default')}</figcaption>
            <div className="lw-console-elements-stage">
              <ExampleBoundary id={story.id} failed={(message) => t('console.elements.failed', { message })}>{createElement(view, exampleProps(story, preset))}</ExampleBoundary>
            </div>
          </figure>
        ))}
      </div>
    </Card>
  );
}

/** The page of one story group. */
function groupPage(stories: readonly Story[]): ComponentType {
  return function UiElementsPage(): ReactNode {
    return (
      <div className="lw-console-elements">
        {stories.map((story) => (
          <StoryCard key={story.id} story={story} />
        ))}
      </div>
    );
  };
}

/** The icon of each story group of the kit. A group the kit adds later gets `layers` until it has its own. */
export const STORY_GROUP_ICONS: Readonly<Record<string, ConsoleIconName>> = {
  Controls: 'sliders-horizontal',
  Inputs: 'text-cursor-input',
  Overlays: 'app-window',
  Content: 'layout-template',
  Navigation: 'compass',
  Feedback: 'message-square-warning',
  Charts: 'chart-column',
  Grid: 'table',
  Dashboard: 'layout-grid',
  Client: 'smartphone',
};

/**
 * One page per story group of `stories`, each a tab of the top entry `ui-elements`. The pages need
 * no leaf and no module.
 */
export function uiElementPages(stories: readonly Story[]): PageEntry[] {
  return storyGroups(stories).map((group, i) => ({
    page: {
      meta: consolePage({
        path: uiElementsPath(group),
        permission: null,
        title: group,
        nav: { group: UI_ELEMENTS_GROUP, parent: 'ui-elements', label: group, icon: STORY_GROUP_ICONS[group] ?? 'layers', order: i },
      }),
      default: groupPage(stories.filter((s) => s.group === group)),
    },
  }));
}
