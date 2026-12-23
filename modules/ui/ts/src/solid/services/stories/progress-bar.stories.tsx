/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import { boolean, defineStory, number, type Story, text } from '../../../stories/index.mts';
import { ProgressBar } from '../progress-bar.tsx';

function ProgressBarStory(props: { value: number; indeterminate: boolean; label: string; name: string; warn: boolean }): JSX.Element {
  return <ProgressBar value={props.indeterminate ? undefined : props.value} label={props.label} name={props.name} warn={props.warn} />;
}

export const progressBarStories: Story[] = [
  defineStory<unknown>({
    id: 'progress-bar',
    layout: 'fill',
    group: 'Feedback',
    component: ProgressBar,
    render: ProgressBarStory,
    about: 'A 12 px bar filled to value, with its label inside. Without a value it is indeterminate.',
    controls: {
      value: number(18, { min: 0, max: 100, about: 'The share that is done, 0 to 100.' }),
      indeterminate: boolean(false, { sample: true, about: 'leaves the value out, for work with an unknown share.' }),
      label: text('18%', { about: 'The text inside the bar.' }),
      name: text('Upload', { about: 'The accessible name of the bar.' }),
      warn: boolean(false, { about: 'Turns the bar to the warning tone.' }),
    },
    presets: { warn: { value: 93, label: '93%', warn: true }, done: { value: 100, label: '100%' }, indeterminate: { indeterminate: true, label: 'Working' } },
  }),
];
