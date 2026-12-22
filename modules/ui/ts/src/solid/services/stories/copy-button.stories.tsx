/** @jsxImportSource solid-js */
import { action, defineStory, type Story, text } from '../../../stories/index.mts';
import { CopyButton } from '../copy-button.tsx';

export const copyButtonStories: Story[] = [
  defineStory({
    id: 'copy-button',
    group: 'Inputs',
    component: CopyButton,
    about: 'A button that copies a text and says so for 2 seconds. Its click does not reach the parent elements.',
    controls: {
      text: text('INV-2026-0042', { about: 'The text that the button copies.' }),
      label: text('Copy', { about: 'The button label.' }),
      copiedLabel: text('Copied', { about: 'The label for 2 seconds after a copy.' }),
      onError: action('onError', { about: 'Called when the copy fails.' }),
    },
    presets: {
      link: { text: 'https://example.com/invoices/42', label: 'Copy link', copiedLabel: 'Link copied' },
      'long text': { text: 'https://example.com/projects/website-redesign/invoices/2026-0042?download=pdf&lang=en' },
    },
  }),
];
