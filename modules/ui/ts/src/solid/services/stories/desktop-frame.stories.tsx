import { defineStory, number, type Story, text } from '../../../stories/index.mts';
import { DesktopFrame } from '../desktop-frame.tsx';

export const desktopFrameStories: Story[] = [
  defineStory({
    id: 'desktop-frame',
    layout: 'fill',
    group: 'Content',
    component: DesktopFrame,
    about: 'A browser window drawn around its children, which lay out at the size of its page. The page shrinks to its column.',
    controls: {
      width: number(1280, { min: 320, max: 2560, about: 'The width of the page in CSS pixels.' }),
      height: number(800, { min: 200, max: 1600, about: 'The height of the page in CSS pixels.' }),
      children: text('The page', { type: 'JSX.Element', about: 'The content of the page.' }),
    },
    presets: { short: { height: 480 } },
  }),
];
