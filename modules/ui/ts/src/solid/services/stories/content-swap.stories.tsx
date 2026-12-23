/** @jsxImportSource solid-js */
import { For, type JSX } from 'solid-js';
import { boolean, defineStory, select, type Story } from '../../../stories/index.mts';
import { ContentSwap } from '../content-swap.tsx';
import { ListSkeleton } from '../placeholders.tsx';

const LISTS: Record<string, number> = { short: 3, long: 7 };

interface ContentSwapStoryProps {
  swapKey: string;
  ready: boolean;
}

function ContentSwapStory(props: ContentSwapStoryProps): JSX.Element {
  return (
    <ContentSwap swapKey={props.swapKey} ready={props.ready} placeholder={() => <ListSkeleton rows={3} />}>
      {(key) => (
        <ul style={{ margin: 0 }}>
          <For each={Array.from({ length: LISTS[key] ?? 1 }, (_, i) => i + 1)}>
            {(i) => (
              <li>
                Item {i} of the {key} list
              </li>
            )}
          </For>
        </ul>
      )}
    </ContentSwap>
  );
}

export const contentSwapStories: Story[] = [
  defineStory<unknown>({
    id: 'content-swap',
    layout: 'fill',
    group: 'Client',
    component: ContentSwap,
    render: ContentSwapStory,
    about: 'Swaps its content in place. The old content fades out, the box keeps its height until the new content is ready, and the new content fades in, so the page moves once.',
    controls: {
      swapKey: select(['short', 'long'], 'short', { about: 'Names the content. A new key starts a swap.' }),
      ready: boolean(true, { about: 'False while the content of the key loads.' }),
    },
    presets: { 'long list': { swapKey: 'long' }, loading: { ready: false } },
  }),
];
