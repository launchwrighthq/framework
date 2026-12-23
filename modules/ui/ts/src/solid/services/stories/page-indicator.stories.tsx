/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import { action, boolean, defineStory, number, select, type Story } from '../../../stories/index.mts';
import { PageIndicator } from '../page-indicator.tsx';
import { controlled } from './panel.mts';

interface PageIndicatorStoryProps {
  count: number;
  index: number;
  look: 'dots' | 'bars';
  buttons: boolean;
  timerMs: number;
  paused: boolean;
  onSelect: (index: number) => void;
}

function PageIndicatorStory(props: PageIndicatorStoryProps): JSX.Element {
  const [index, change] = controlled(
    () => props.index,
    (next) => props.onSelect(next),
  );
  return <PageIndicator count={props.count} index={index()} look={props.look} label="Photos" onSelect={props.buttons ? change : undefined} timer={props.timerMs > 0 ? { ms: props.timerMs, paused: props.paused } : undefined} />;
}

export const pageIndicatorStories: Story[] = [
  defineStory<unknown>({
    id: 'page-indicator',
    layout: 'fill',
    group: 'Client',
    component: PageIndicator,
    render: PageIndicatorStory,
    about: 'The place in a row of pages: a dot or a bar for each page. With onSelect each mark is a button. Without it a screen reader skips the marks.',
    controls: {
      count: number(5, { min: 1, max: 12, about: 'The count of pages.' }),
      index: number(1, { min: 0, max: 11, about: 'The current page, from 0.' }),
      look: select(['dots', 'bars'], 'dots', { about: 'Dots for photos, bars for a story that runs by time.' }),
      buttons: boolean(true, { sample: true, about: 'passes onSelect.' }),
      timerMs: number(0, { min: 0, max: 20000, step: 500, sample: true, about: 'the time that fills the current mark, in milliseconds. 0 passes no timer.' }),
      paused: boolean(false, { sample: true, about: 'holds the fill of the timer.' }),
      onSelect: action('onSelect', { about: 'Called with the chosen page.' }),
    },
    presets: { bars: { look: 'bars' }, timed: { look: 'bars', timerMs: 5000 }, 'marks only': { buttons: false } },
  }),
];
