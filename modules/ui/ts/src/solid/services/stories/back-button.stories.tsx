/** @jsxImportSource solid-js */
import { action, defineStory, select, type Story, text } from '../../../stories/index.mts';
import { BackButton } from '../back-button.tsx';

export const backButtonStories: Story[] = [
  defineStory<unknown>({
    id: 'back-button',
    group: 'Client',
    component: BackButton,
    about: 'The way back from a page, in a touch target of 44 px. The back button of the host calls it too. The arrow points right in a right-to-left page.',
    controls: {
      label: text('Back', { about: 'The accessible name. Without it the kit text gives the word.' }),
      look: select(['plain', 'disc'], 'plain', { about: 'Disc draws a round ground under the arrow, such as over a picture.' }),
      onBack: action('onBack', { about: 'Called on a click and on the back button of the host.' }),
    },
    presets: { disc: { look: 'disc' } },
  }),
];
