/** @jsxImportSource react */
import type { ReactNode } from 'react';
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

function ScrollRowStory({ items, title, action, ...props }: ScrollRowStoryProps): ReactNode {
  return (
    <ScrollRow {...props} title={title || undefined} action={action ? <Button variant="link" size="sm" href="#all">{action}</Button> : undefined}>
      {Array.from({ length: items }, (_, i) => (
        <a key={i} href={`#item-${i + 1}`} style={{ width: 160, color: 'inherit', textDecoration: 'none' }}>
          <Image src={scene(i, 480, 640)} alt="" ratio="3 / 4" />
          <span style={{ display: 'block', marginTop: 8 }}>{SCENE_NAMES[i % SCENE_NAMES.length]}</span>
        </a>
      ))}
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
