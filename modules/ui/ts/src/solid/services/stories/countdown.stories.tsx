/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import { action, defineStory, number, select, type Story, text } from '../../../stories/index.mts';
import { Countdown } from '../countdown.tsx';

/** A fixed clock, so that a capture of the story shows the same figures each time. */
const NOW = Date.UTC(2030, 0, 1);

interface CountdownStoryProps {
  seconds: number;
  look: 'boxes' | 'pill';
  size: 'md' | 'lg';
  label: string;
  ended: string;
  locale: string;
  onEnd: () => void;
}

function CountdownStory(props: CountdownStoryProps): JSX.Element {
  return <Countdown until={NOW + props.seconds * 1000} now={() => NOW} look={props.look} size={props.size} label={props.label} ended={props.ended} locale={props.locale} onEnd={props.onEnd} />;
}

export const countdownStories: Story[] = [
  defineStory<unknown>({
    id: 'countdown',
    group: 'Content',
    component: Countdown,
    render: CountdownStory,
    about: 'The time left to a moment, one step per second. The figures keep their order in a right-to-left page, and the unit names come from the locale. The clock of this story stands still.',
    controls: {
      seconds: number(187_384, { min: 0, max: 2_000_000, sample: true, about: 'the time left in this story. The component takes the end as until.' }),
      look: select(['boxes', 'pill'], 'boxes', { about: 'One box per unit, or one line.' }),
      size: select(['md', 'lg'], 'md', { about: 'The size of the figures.' }),
      label: text('Sale ends in', { about: 'Assistive technology reads it before the time left.' }),
      ended: text('The sale is over', { type: 'JSX.Element', about: 'What shows when the time is over.' }),
      locale: select(['en', 'de', 'ar', 'fa'], 'en', { about: 'The locale of the digits and of the unit names.' }),
      onEnd: action('onEnd', { about: 'Called once when the count reaches zero.' }),
    },
    presets: { large: { size: 'lg' }, pill: { look: 'pill' }, 'last day': { look: 'pill', seconds: 7_447 }, arabic: { locale: 'ar' }, ended: { seconds: 0 } },
  }),
];
