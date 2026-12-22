/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import { boolean, defineStory, select, type Story } from '../../../stories/index.mts';
import { Separator, type SeparatorProps } from '../separator.tsx';

/** Two texts with the line between them, because a line alone shows nothing of its use. */
function SeparatorStory(props: { orientation: SeparatorProps['orientation']; decorative: boolean }): JSX.Element {
  return (
    <div style={props.orientation === 'vertical' ? { display: 'flex', gap: '12px', height: '20px' } : { display: 'grid', gap: '12px' }}>
      <span>Billing</span>
      <Separator orientation={props.orientation} decorative={props.decorative} />
      <span>Members</span>
    </div>
  );
}

export const separatorStories: Story[] = [
  defineStory<unknown>({
    id: 'separator',
    layout: 'fill',
    group: 'Content',
    component: Separator,
    render: SeparatorStory,
    about: 'A 1 px line between two blocks, or between two words when it is vertical.',
    controls: {
      orientation: select(['horizontal', 'vertical'], 'horizontal', { about: 'The direction of the line.' }),
      decorative: boolean(true, { about: 'Assistive technology skips a decorative line.' }),
    },
    presets: { vertical: { orientation: 'vertical' }, semantic: { decorative: false } },
  }),
];
