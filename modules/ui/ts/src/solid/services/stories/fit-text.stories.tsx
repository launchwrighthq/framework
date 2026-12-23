/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import { defineStory, number, type Story, text } from '../../../stories/index.mts';
import { FitText } from '../fit-text.tsx';

function FitTextStory(props: { text: string; minScale: number; width: number }): JSX.Element {
  return (
    <div style={{ width: `${props.width}px`, 'max-width': '100%', 'font-size': '24px', 'font-weight': 600 }}>
      <FitText text={props.text} minScale={props.minScale} />
    </div>
  );
}

export const fitTextStories: Story[] = [
  defineStory<unknown>({
    id: 'fit-text',
    group: 'Content',
    component: FitText,
    render: FitTextStory,
    about: 'One line that shrinks its font to fit the width of its parent. When the smallest font is still too wide, the line wraps.',
    controls: {
      text: text('Your order is on its way', { about: 'The line.' }),
      minScale: number(0.8, { min: 0.3, max: 1, step: 0.05, about: 'The smallest share of the font size before the line wraps.' }),
      width: number(250, { min: 80, max: 600, step: 10, sample: true, about: 'the width of the parent in px, for this story only.' }),
    },
    presets: { fits: { width: 360 }, wraps: { width: 160 } },
  }),
];
