import { defineStory, json, type Story, text } from '@launchwrighthq/ui/stories';
import type { ReactNode } from 'react';
import { PhonePreview, type PhonePreviewProps } from '../phone-preview.tsx';
import { withoutEmpty } from './chart-samples.mts';
import { PageStage, SAMPLE_PICTURE } from './page-samples.mts';
import { StoryConsole } from './story-console.tsx';

function PhonePreviewStory(props: PhonePreviewProps): ReactNode {
  return (
    <StoryConsole>
      <PageStage>
        <PhonePreview {...withoutEmpty(props)} />
      </PageStage>
    </StoryConsole>
  );
}

export const phonePreviewStories: Story[] = [
  defineStory<unknown>({
    id: 'phone-preview',
    group: 'Content',
    component: PhonePreview,
    render: PhonePreviewStory,
    from: '@launchwrighthq/console/react',
    about: 'A message as a phone shows it: the sender, the picture, the title, the text and the buttons. A form beside it updates it on each key press. The buttons are a picture and do nothing.',
    controls: {
      title: text('Your report is ready', { about: 'The bold first line.' }),
      body: text('The report of November has 24 pages. Open it before 20 December.', { about: 'The text of the message.', multiline: true }),
      sender: text('Reports', { about: 'The name over the message.' }),
      buttons: json(['Open the report'], { type: 'string[]', about: 'The labels of the buttons under the message.' }),
      image: text('', { type: 'string | null', about: 'The URL of the picture over the text.' }),
      emptyText: text('', { about: 'The text with no title and no body. Default: "Type a title and a body."' }),
      label: text('', { about: 'The name of the preview for assistive technology. Default: "Preview".' }),
    },
    presets: {
      'with picture': { image: SAMPLE_PICTURE },
      'two buttons': { buttons: ['Open the report', 'Remind me later'] },
      'text only': { title: '', sender: '', buttons: [] },
      empty: { title: '', body: '' },
      'long text': { body: 'The report of November has 24 pages.\n\nIt lists each invoice, each reminder and each note of the month. The last page compares the month with October and names the three projects that grew the most.' },
    },
  }),
];
