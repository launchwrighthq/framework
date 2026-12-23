/** @jsxImportSource solid-js */
import { boolean, defineStory, number, select, type Story, text } from '../../../stories/index.mts';
import { ScrollToTop } from '../scroll-to-top.tsx';


export const scrollToTopStories: Story[] = [
  defineStory({
    id: 'scroll-to-top',
    group: 'Client',
    component: ScrollToTop,
    about: 'A round button that scrolls the page back to its start. In a page it shows after 400 pixels of scroll. The story sets visible, because the frame does not scroll.',
    controls: {
      visible: boolean(true, { about: 'Shows or hides the button. Leave it out, and the scroll decides.' }),
      after: number(400, { min: 0, max: 4000, step: 100, about: 'The scroll in pixels after which the button shows.' }),
      label: text('Back to top', { about: 'The accessible name.' }),
      placement: select(['fixed', 'static'], 'static', { about: 'Fixed stands at the bottom end corner of the screen.' }),
    },
    presets: { hidden: { visible: false }, fixed: { placement: 'fixed' } },
  }),
];
