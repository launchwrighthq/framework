/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import { action, boolean, defineStory, number, type Story, text } from '../../../stories/index.mts';
import { Slider } from '../slider.tsx';
import { type Controlled, controlledValue } from './panel.mts';

interface SliderStoryProps {
  label: string;
  min: number;
  max: number;
  step: number;
  unit: string;
  minLabel: string;
  maxLabel: string;
  labelHidden: boolean;
  disabled: boolean;
}

function SliderStory(props: Controlled<number, SliderStoryProps>): JSX.Element {
  const [value, change] = controlledValue(props);
  return (
    <div style={{ 'max-width': '420px', margin: '0 auto' }}>
      <Slider
        label={props.label}
        value={value()}
        onChange={change}
        min={props.min}
        max={props.max}
        step={props.step}
        format={(next) => `${next}${props.unit}`}
        minLabel={props.minLabel}
        maxLabel={props.maxLabel}
        labelHidden={props.labelHidden}
        disabled={props.disabled}
      />
    </div>
  );
}

export const sliderStories: Story[] = [
  defineStory<unknown>({
    id: 'slider',
    layout: 'fill',
    group: 'Inputs',
    component: Slider,
    render: SliderStory,
    about: 'A native range input with its label and its value. The arrow keys, Page Up, Page Down, Home and End move it.',
    controls: {
      label: text('Volume', { type: 'JSX.Element', about: 'The label of the slider.' }),
      value: number(60, { min: 0, max: 1000, about: 'The value.' }),
      min: number(0, { min: 0, max: 1000, about: 'The left end.' }),
      max: number(100, { min: 1, max: 1000, about: 'The right end.' }),
      step: number(1, { min: 1, max: 100, about: 'The step of one arrow key.' }),
      unit: text('%', { sample: true, about: 'this story writes it after the value, through format.' }),
      minLabel: text('', { type: 'JSX.Element', about: 'The text under the left end.' }),
      maxLabel: text('', { type: 'JSX.Element', about: 'The text under the right end.' }),
      labelHidden: boolean(false, { about: 'Keeps the label for assistive technology only.' }),
      disabled: boolean(false, { about: 'Turns the slider off.' }),
      onChange: action('onChange', { about: 'Called with the new value.' }),
    },
    presets: {
      ends: { label: 'Tone', value: 30, unit: '', minLabel: 'Calm', maxLabel: 'Lively' },
      steps: { label: 'Distance', value: 25, min: 5, max: 50, step: 5, unit: ' km', minLabel: '5 km', maxLabel: '50 km' },
      disabled: { disabled: true },
    },
  }),
];
