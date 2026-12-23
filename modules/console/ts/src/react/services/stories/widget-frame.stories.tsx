import { usePanelState } from '@launchwrighthq/ui/react/stories';
import { action, boolean, defineStory, json, select, type Story, text } from '@launchwrighthq/ui/stories';
import { type ReactNode, useMemo } from 'react';
import { BarList } from '../bar-list.tsx';
import { usePoll } from '../data.mts';
import { useWidgetData, WidgetFrame, type WidgetFrameProps } from '../widget-frame.tsx';
import { defineWidget, type WidgetDef, type WidgetProps } from '../widgets.tsx';
import { LONG_TEXT, PageStage, sampleCall } from './page-samples.mts';
import { StoryConsole } from './story-console.tsx';

const ROWS = [
  { key: 'search', label: 'Search', value: 1840, share: 0.46 },
  { key: 'direct', label: 'Direct', value: 1320, share: 0.33 },
  { key: 'mail', label: 'Mail', value: 840, share: 0.21 },
];
const CHOICE: WidgetProps = { range: '7d', filters: { device: 'all' } };

type BodyState = 'ready' | 'waiting' | 'refreshing' | 'failed';

async function readRows(state: BodyState): Promise<typeof ROWS> {
  if (state === 'waiting') return new Promise<never>(() => undefined);
  await sampleCall(state === 'failed');
  return ROWS;
}

function Visits({ state }: { state: BodyState }): ReactNode {
  const poll = usePoll(() => readRows(state), null);
  const rows = useWidgetData(state === 'refreshing' ? { ...poll, data: ROWS, loading: true } : poll);
  return <BarList label="Visits by source" rows={rows ?? []} loading={rows === undefined} loadingRows={ROWS.length} />;
}

interface FrameStoryProps extends Required<Pick<WidgetFrameProps, 'choice' | 'onChange' | 'ready' | 'editing' | 'onDropWidget'>> {
  title: string;
  hint: string;
  body: BodyState;
  pickers: boolean;
  menu: 'none' | 'hide' | 'edit';
  lifted: boolean;
  onHide: () => void;
  onRemove: () => void;
}

function widgetOf({ title, hint, body, pickers }: Pick<FrameStoryProps, 'title' | 'hint' | 'body' | 'pickers'>): WidgetDef {
  return defineWidget({
    id: 'visits.sources',
    title,
    ...(hint === '' ? {} : { hint }),
    ...(pickers
      ? {
          ranges: ['today', '7d', '30d'],
          filters: [
            {
              key: 'device',
              label: 'Device',
              options: [
                { value: 'all', label: 'All devices' },
                { value: 'phone', label: 'Phone' },
                { value: 'desktop', label: 'Desktop' },
              ],
            },
          ],
        }
      : {}),
    component: () => <Visits state={body} />,
  });
}

function FrameSample({ choice: given, onChange, ready, editing, onDropWidget, title, hint, body, pickers, menu, lifted, onHide, onRemove }: FrameStoryProps): ReactNode {
  const [choice, setChoice] = usePanelState(given);
  const widget = useMemo(() => widgetOf({ title, hint, body, pickers }), [title, hint, body, pickers]);
  return (
    <WidgetFrame
      widget={widget}
      choice={choice}
      onChange={(next) => {
        setChoice(next);
        onChange(next);
      }}
      ready={ready}
      editing={editing}
      onDropWidget={onDropWidget}
      onHide={menu === 'hide' ? onHide : undefined}
      edit={menu === 'edit' ? { lifted, onGripKeyDown: () => undefined, onRemove } : undefined}
    />
  );
}

function WidgetFrameStory(props: FrameStoryProps): ReactNode {
  return (
    <StoryConsole>
      <PageStage>
        <FrameSample {...props} />
      </PageStage>
    </StoryConsole>
  );
}

export const widgetFrameStories: Story[] = [
  defineStory<unknown>({
    id: 'widget-frame',
    group: 'Dashboard',
    component: WidgetFrame,
    render: WidgetFrameStory,
    from: '@launchwrighthq/console/react',
    layout: 'fill',
    about: 'The frame of one dashboard widget: the title, the range picker, the filters and the menu over the widget body. A body that throws shows one error line with Retry. A new read dims the body under a thin bar.',
    controls: {
      title: text('Visits by source', { about: 'Of the sample: the title of the widget.' }),
      hint: text('Each visit counts once per day.', { about: 'Of the sample: the hint of the widget, in the tooltip after the title.' }),
      pickers: boolean(true, { about: 'Of the sample: the widget offers three ranges and a device filter.' }),
      body: select(['ready', 'waiting', 'refreshing', 'failed'], 'ready', { about: 'Of the sample: the state of the read in the widget body.' }),
      choice: json(CHOICE, { type: 'WidgetProps', about: 'The range and the filters that the widget shows. The sample rows are the same for each choice.' }),
      ready: boolean(true, { about: 'False while the saved choice loads: the frame draws the placeholder of the widget and no body.' }),
      menu: select(['none', 'hide', 'edit'], 'none', { about: 'Of the sample: passes onHide, which shows Hide in the menu, or edit, which shows the grip of the board and Remove.' }),
      lifted: boolean(false, { about: 'Of the sample: lifted of the edit prop. The operator moves the widget by its grip.' }),
      editing: boolean(false, { about: 'Shows a grip that drags the frame onto another frame. A board with places uses edit in its place.' }),
      onChange: action('onChange', { about: 'Called with the new range and filters.' }),
      onHide: action('onHide', { about: 'Called on Hide in the menu.' }),
      onRemove: action('onRemove', { about: 'Of the sample: onRemove of the edit prop, called on Remove in the menu.' }),
      onDropWidget: action('onDropWidget', { about: 'With editing: called with the id of a frame that was dropped on this one.' }),
    },
    presets: {
      'saved choice loads': { ready: false },
      waiting: { body: 'waiting' },
      refreshing: { body: 'refreshing' },
      failed: { body: 'failed' },
      'with hide': { menu: 'hide' },
      'edit mode': { menu: 'edit' },
      lifted: { menu: 'edit', lifted: true },
      'drag grip': { editing: true },
      plain: { pickers: false, hint: '' },
      'long title': { title: LONG_TEXT },
    },
  }),
];
