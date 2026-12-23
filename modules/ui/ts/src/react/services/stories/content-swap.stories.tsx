/** @jsxImportSource react */
import type { ReactNode } from 'react';
import { boolean, defineStory, select, type Story } from '../../../stories/index.mts';
import { ContentSwap } from '../content-swap.tsx';
import { ListSkeleton } from '../placeholders.tsx';

const LISTS: Record<string, number> = { short: 3, long: 7 };

interface ContentSwapStoryProps {
  swapKey: string;
  ready: boolean;
}

function ContentSwapStory({ swapKey, ready }: ContentSwapStoryProps): ReactNode {
  return (
    <ContentSwap swapKey={swapKey} ready={ready} placeholder={() => <ListSkeleton rows={3} />}>
      {(key) => (
        <ul style={{ margin: 0 }}>
          {Array.from({ length: LISTS[key] ?? 1 }, (_, i) => (
            <li key={i}>
              Item {i + 1} of the {key} list
            </li>
          ))}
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
