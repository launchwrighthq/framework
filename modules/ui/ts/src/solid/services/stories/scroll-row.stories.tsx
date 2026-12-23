/** @jsxImportSource solid-js */
import { For, type JSX } from 'solid-js';
import { defineStory, number, select, type Story, text } from '../../../stories/index.mts';
import { scene, SCENE_NAMES } from '../../../stories/services/sample-media.mts';
import { Button } from '../button.tsx';
import { Image } from '../image.tsx';
import { ScrollRow } from '../scroll-row.tsx';

interface ScrollRowStoryProps {
  label: string;
  title: string;
  action: string;
  items: number;
  snap: 'start' | 'center' | 'none';
  gap: number;
  pager: 'auto' | 'none';
}

function ScrollRowStory(props: ScrollRowStoryProps): JSX.Element {
  return (
    <ScrollRow label={props.label} title={props.title || undefined} action={props.action ? <Button variant="link" size="sm" href="#all">{props.action}</Button> : undefined} snap={props.snap} gap={props.gap} pager={props.pager}>
      <For each={Array.from({ length: props.items }, (_, i) => i)}>
        {(i) => (
          <a href={`#item-${i + 1}`} style={{ width: '160px', color: 'inherit', 'text-decoration': 'none' }}>
            <Image src={scene(i, 480, 640)} alt="" ratio="3 / 4" />
            <span style={{ display: 'block', 'margin-top': '8px' }}>{SCENE_NAMES[i % SCENE_NAMES.length]}</span>
          </a>
        )}
      </For>
    </ScrollRow>
  );
}

export const scrollRowStories: Story[] = [
  defineStory<unknown>({
    id: 'scroll-row',
    layout: 'fill',
    group: 'Client',
    component: ScrollRow,
    render: ScrollRowStory,
    about: 'One row of items that scrolls sideways: by finger, by mouse drag, by key and by the two page buttons. The side with hidden items fades.',
    controls: {
      label: text('New this week', { about: 'The name of the row for assistive technology.' }),
      title: text('New this week', { about: 'The title over the row.' }),
      action: text('View all', { about: 'The label of a link before the page buttons.' }),
      items: number(12, { min: 0, max: 40, sample: true, about: 'the count of items.' }),
      snap: select(['start', 'center', 'none'], 'start', { about: 'The point where an item comes to rest.' }),
      gap: number(12, { min: 0, max: 48, about: 'The space between two items, in pixels.' }),
      pager: select(['auto', 'none'], 'auto', { about: 'The two page buttons.' }),
    },
    presets: { 'all fit': { items: 2 }, center: { snap: 'center' }, bare: { title: '', action: '', pager: 'none' }, 'long text': { title: 'Everything new in your library since the last time you opened the app on this device' } },
  }),
];
