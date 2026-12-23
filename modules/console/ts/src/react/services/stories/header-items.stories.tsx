import { boolean, defineStory, json, select, type Story, text } from '@launchwrighthq/ui/stories';
import { type ReactNode, useMemo } from 'react';
import { usePoll } from '../data.mts';
import { HeaderCounter, type HeaderCounterProps, HeaderItemContext, type HeaderItemDef, HeaderItems, LastUpdate } from '../header-items.tsx';
import { ICON_NAMES } from '../icons.tsx';
import { EnvironmentBadge } from '../shell.tsx';
import { PageStage } from './page-samples.mts';
import { StoryConsole } from './story-console.tsx';

const FROM = '@launchwrighthq/console/react';

function HeaderCounterStory(props: HeaderCounterProps): ReactNode {
  return (
    <PageStage>
      <HeaderCounter {...props} />
    </PageStage>
  );
}

/** One read with an answer. `LastUpdate` shows the time of the last answer in the tab. */
function SampleRead(): ReactNode {
  usePoll(() => Promise.resolve(true), null);
  return null;
}

interface ItemsStoryProps {
  items: HeaderCounterProps[];
  lastUpdate: boolean;
}

function HeaderItemsStory({ items, lastUpdate }: ItemsStoryProps): ReactNode {
  const defs = useMemo(() => items.map((item, at): HeaderItemDef => ({ id: `item-${at}`, component: () => <HeaderCounter {...item} /> })), [items]);
  return (
    <StoryConsole>
      <PageStage>
        <div className="lw-console-toolbar">
          <HeaderItemContext.Provider value={defs}>
            <HeaderItems />
          </HeaderItemContext.Provider>
          {lastUpdate ? (
            <>
              <SampleRead />
              <LastUpdate />
            </>
          ) : null}
        </div>
      </PageStage>
    </StoryConsole>
  );
}

interface BadgeStoryProps {
  environment: string;
  version: string;
  release: string;
}

function EnvironmentBadgeStory(props: BadgeStoryProps): ReactNode {
  return (
    <StoryConsole key={JSON.stringify(props)} me={props}>
      <PageStage>
        <EnvironmentBadge />
      </PageStage>
    </StoryConsole>
  );
}

const COUNTERS: HeaderCounterProps[] = [
  { icon: 'users', value: 1284, label: 'Online now' },
  { icon: 'receipt', value: 42, label: 'Orders today' },
];

export const headerItemsStories: Story[] = [
  defineStory<unknown>({
    id: 'header-counter',
    group: 'Navigation',
    component: HeaderCounter,
    render: HeaderCounterStory,
    from: FROM,
    about: 'A live figure in the header: an icon and a number. The tooltip names what it counts.',
    controls: {
      icon: select(ICON_NAMES, 'users', { type: 'ConsoleIconName', about: 'The icon before the number.' }),
      value: json(1284, { type: 'number | null', about: 'The figure. Null shows a dash.' }),
      label: text('Online now', { about: 'What the figure counts. It is the tooltip and the accessible name.' }),
    },
    presets: {
      'no value': { value: null },
      zero: { value: 0 },
      'large number': { icon: 'receipt', value: 1_284_500, label: 'Orders this year' },
    },
  }),
  defineStory<unknown>({
    id: 'header-items',
    group: 'Navigation',
    component: HeaderItems,
    parts: [LastUpdate],
    render: HeaderItemsStory,
    from: FROM,
    about:
      'The items that the app adds to the shell header, and after them the time of the last answer of the server. An item shows when the operator holds its permission, and a crash hides that item only. LastUpdate shows the real time of the last read in this frame. The shell hides it under 1025 px.',
    controls: {
      items: json(COUNTERS, { type: 'HeaderItemDef[]', about: 'Of the sample: the items of HeaderItemContext. This story draws a HeaderCounter from each entry.' }),
      lastUpdate: boolean(true, { about: 'Of the sample: draws LastUpdate after one read that has an answer.' }),
    },
    presets: {
      'one item': { items: COUNTERS.slice(0, 1) },
      'items only': { lastUpdate: false },
      'no items': { items: [] },
    },
  }),
  defineStory<unknown>({
    id: 'environment-badge',
    group: 'Navigation',
    component: EnvironmentBadge,
    render: EnvironmentBadgeStory,
    from: FROM,
    about: 'The environment of the server in the header. Production is red, staging is yellow and any other name is grey. The version and the release are its title and its text for assistive technology.',
    controls: {
      environment: text('production', { about: 'Of the sample: the environment of the signed-in session.' }),
      version: text('1.4.0', { about: 'Of the sample: the version of the server.' }),
      release: text('240-a1b2c3d', { about: 'Of the sample: the release id of the server.' }),
    },
    presets: {
      staging: { environment: 'staging' },
      preview: { environment: 'preview' },
      development: { environment: 'development', release: 'dev' },
    },
  }),
];
