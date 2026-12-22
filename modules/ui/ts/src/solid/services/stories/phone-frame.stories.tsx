import { boolean, defineStory, number, type Story, text } from '../../../stories/index.mts';
import { PhoneFrame } from '../phone-frame.tsx';

export const phoneFrameStories: Story[] = [
  defineStory({
    id: 'phone-frame',
    layout: 'fill',
    group: 'Content',
    component: PhoneFrame,
    about: 'A phone drawn around its children, which lay out at the size of its screen. The phone shrinks to its column.',
    controls: {
      width: number(240, { min: 200, max: 600, about: 'The width of the screen in CSS pixels.' }),
      height: number(420, { min: 200, max: 1200, about: 'The height of the screen in CSS pixels.' }),
      island: boolean(true, { about: 'The camera pill over the top of the screen.' }),
      children: text('', { type: 'JSX.Element', about: 'The content of the screen.' }),
    },
    presets: { 'full size': { width: 390, height: 844 }, 'no island': { island: false }, small: { width: 200, height: 320 } },
  }),
];
