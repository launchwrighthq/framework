/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import { action, defineStory, number, type Story, text } from '../../../stories/index.mts';
import { CodeInput } from '../code-input.tsx';
import { type Controlled, controlledValue } from './panel.mts';

function CodeInputStory(props: Controlled<string, { label: string; length: number; onComplete: (value: string) => void }>): JSX.Element {
  const [value, change] = controlledValue(props);
  return <CodeInput label={props.label} length={props.length} value={value()} onChange={change} onComplete={(code) => props.onComplete(code)} />;
}

export const codeInputStories: Story[] = [
  defineStory<unknown>({
    id: 'code-input',
    layout: 'fill',
    group: 'Inputs',
    component: CodeInput,
    render: CodeInputStory,
    about: 'A field for a one-time code. It takes digits only, stops at the length and accepts the code that the browser fills in.',
    controls: {
      label: text('Sign-in code', { about: 'The label above the field.' }),
      length: number(6, { min: 4, max: 8, about: 'The count of digits.' }),
      value: text('', { about: 'The digits typed so far.' }),
      onChange: action('onChange', { about: 'Called with the digits after each edit.' }),
      onComplete: action('onComplete', { about: 'Called once when the last digit is typed.' }),
    },
    presets: { filled: { value: '482913' }, 'four digits': { length: 4, value: '' } },
  }),
];
