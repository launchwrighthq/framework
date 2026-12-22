/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import { action, boolean, defineStory, type Story, text } from '../../../stories/index.mts';
import { DIALOG_CONTROLS, type DialogStoryProps } from '../../../stories/services/sample-controls.mts';
import { scene } from '../../../stories/services/sample-media.mts';
import { Button } from '../button.tsx';
import { FullScreen, FullScreenBody, FullScreenFooter } from '../full-screen.tsx';
import { overlay } from './panel.mts';

interface FullScreenStoryProps extends DialogStoryProps {
  titleHidden: boolean;
  drag: boolean;
  picture: boolean;
  steps: boolean;
  onBack: () => void;
}

function FullScreenStory(props: FullScreenStoryProps): JSX.Element {
  const { open, show, close } = overlay(props);
  return (
    <>
      <Button variant="secondary" onClick={show}>
        Open the tour
      </Button>
      <FullScreen
        open={open()}
        onClose={close}
        title={props.title}
        description={props.description}
        titleHidden={props.titleHidden}
        drag={props.drag}
        ground={props.picture ? <img src={scene(1, 600, 900)} alt="" style={{ opacity: 0.35 }} /> : undefined}
        onBack={props.steps ? () => props.onBack() : undefined}
      >
        <FullScreenBody>
          <p>{props.children}</p>
        </FullScreenBody>
        <FullScreenFooter>
          <Button size="lg" fullWidth onClick={close}>
            Continue
          </Button>
        </FullScreenFooter>
      </FullScreen>
    </>
  );
}

export const fullScreenStories: Story[] = [
  defineStory<unknown>({
    id: 'full-screen',
    group: 'Client',
    component: FullScreen,
    parts: [FullScreenBody, FullScreenFooter],
    render: FullScreenStory,
    about: 'A modal layer over the whole screen, inside the safe areas, with the keyboard rules of a dialog. The FullScreenFooter stays at the bottom edge.',
    controls: {
      ...DIALOG_CONTROLS,
      title: text('Welcome to the studio', { about: 'The heading that labels the layer.' }),
      description: text('A tour in three steps', { about: 'A line under the heading. It describes the layer.' }),
      children: text('Start with a sketch. You can change every part of it later.', { about: 'The body of the layer.', multiline: true }),
      titleHidden: boolean(false, { about: 'Hides the title from the eye. It still names the layer.' }),
      drag: boolean(false, { about: 'Closes the layer with a drag down, and with a swipe from the leading screen edge.' }),
      onBack: action('onBack', { about: 'Goes one step back. It draws a back button, and the back button of the host calls it.' }),
      steps: boolean(false, { about: 'Of the sample: gives the layer an onBack.' }),
      picture: boolean(false, { about: 'Of the sample: a picture as the ground of the layer.' }),
    },
    presets: {
      open: { open: true },
      ground: { open: true, picture: true, drag: true },
      steps: { open: true, steps: true },
      'title hidden': { open: true, titleHidden: true, description: '' },
    },
  }),
];
