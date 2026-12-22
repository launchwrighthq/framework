import { action, boolean, defineStory, json, number, select, type Story, text } from '../../../stories/index.mts';
import { Stepper } from '../stepper.tsx';

export const stepperStories: Story[] = [
  defineStory({
    id: 'stepper',
    layout: 'fill',
    group: 'Navigation',
    component: Stepper,
    about: 'The steps of a flow. Done steps are marked and can be buttons, and the current step is announced as the current step. The vertical form shows the progress of a job.',
    controls: {
      steps: json(['Account', 'Plan', 'Payment', 'Done'], { type: 'JSX.Element[]', about: 'The step labels.' }),
      current: number(1, { min: 0, max: 20, about: 'The index of the current step, from 0.' }),
      label: text('Sign-up steps', { about: 'The name of the list for assistive technology.' }),
      onPick: action('onPick', { about: 'Makes each done step a button. Called with its index.' }),
      running: boolean(false, { about: 'The current step is at work.' }),
      failed: json({}, { type: 'Record<number, ReactNode>', about: 'The failed steps by index, each with its message.' }),
      size: select(['sm', 'md'], 'md', { about: 'The size of the marks.' }),
      vertical: boolean(false, { about: 'One step per line with a state icon.' }),
    },
    presets: {
      start: { current: 0 },
      done: { current: 4 },
      small: { size: 'sm' },
      failed: { current: 3, failed: { 2: 'The card was refused.' } },
      job: { steps: ['Read the file', 'Check the rows', 'Write the records', 'Send the report'], current: 2, running: true, vertical: true },
    },
  }),
];
