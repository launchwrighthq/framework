/** @jsxImportSource react */
import type { ReactNode } from 'react';
import { defineStory, select, type Story, text } from '../../../stories/index.mts';
import type { ImageFit } from '../../../services/machines/image.mts';
import { scene } from '../../../stories/services/sample-media.mts';
import { Image } from '../image.tsx';

interface ImageStoryProps {
  src: string;
  alt: string;
  ratio: string;
  fit: ImageFit;
  loading: 'lazy' | 'eager';
}

function ImageStory(props: ImageStoryProps): ReactNode {
  return (
    <div style={{ maxWidth: 480, margin: '0 auto' }}>
      <Image {...props} />
    </div>
  );
}

export const imageStories: Story[] = [
  defineStory<unknown>({
    id: 'image',
    layout: 'fill',
    group: 'Client',
    component: Image,
    render: ImageStory,
    about: 'An image in a frame of a fixed ratio, so the page does not move when it loads. It takes sized candidates, fills the frame with a blurred copy of art that does not fit, and shows a fallback for a source that does not load.',
    controls: {
      src: text(scene(0), { about: 'The source. An empty one shows the fallback.' }),
      alt: text('Lake at noon', { about: 'The text alternative.' }),
      ratio: text('16 / 9', { about: 'The CSS aspect-ratio of the frame.' }),
      fit: select(['cover', 'contain', 'blur', 'auto'], 'cover', { about: 'Auto crops art that nearly fits and shows other art whole over a blurred copy.' }),
      loading: select(['lazy', 'eager'], 'lazy', { about: 'Eager for an image in the first screen.' }),
    },
    presets: { 'blur fill': { src: scene(1, 600, 900), alt: 'Desert at dusk', fit: 'auto' }, contain: { src: scene(3, 600, 900), alt: 'Forest in spring', fit: 'contain' }, square: { ratio: '1 / 1' }, fallback: { src: '' } },
  }),
];
