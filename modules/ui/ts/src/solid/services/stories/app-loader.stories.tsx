/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import { action, boolean, defineStory, number, type Story, text } from '../../../stories/index.mts';
import { AppLoader } from '../app-loader.tsx';

interface LoaderStoryProps {
  waiting: boolean;
  delayMs: number;
  minSeenMs: number;
  ceilingMs: number;
  cover: boolean;
  children: string;
  onCeiling: () => void;
}

function AppLoaderStory(props: LoaderStoryProps): JSX.Element {
  return (
    <div style={{ position: 'relative', height: '220px', display: 'grid', 'place-items': 'center', overflow: 'hidden' }}>
      <span>The page under the loader</span>
      <AppLoader place="box" waiting={props.waiting} delayMs={props.delayMs} minSeenMs={props.minSeenMs} ceilingMs={props.ceilingMs} cover={props.cover} onCeiling={props.onCeiling}>
        {props.children}
      </AppLoader>
    </div>
  );
}

export const appLoaderStories: Story[] = [
  defineStory<unknown>({
    id: 'app-loader',
    layout: 'fill',
    group: 'Feedback',
    component: AppLoader,
    render: AppLoaderStory,
    about: 'The one loader of an app. It waits before it shows, stays for a least time so that it does not blink, and leaves at a ceiling. This story puts it in a box. Switch waiting to see it come and go.',
    controls: {
      waiting: boolean(true, { about: 'True while the app waits.' }),
      delayMs: number(0, { min: 0, max: 5000, step: 100, about: 'The wait before the loader shows. The default of the component is 400.' }),
      minSeenMs: number(450, { min: 0, max: 5000, step: 50, about: 'The least time that a loader stays.' }),
      ceilingMs: number(60_000, { min: 1000, max: 120_000, step: 1000, about: 'The longest time that one wait holds the loader.' }),
      cover: boolean(false, { about: 'Hides the page under the loader.' }),
      children: text('', { type: 'JSX.Element', about: 'Under the mark, such as a status line.' }),
      onCeiling: action('onCeiling', { about: 'Called when a wait reaches the ceiling.' }),
    },
    presets: { cover: { cover: true }, status: { cover: true, children: 'Opening your library' }, idle: { waiting: false } },
  }),
];
