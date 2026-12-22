/** @jsxImportSource solid-js */
import { defineStory, select, type Story, text } from '../../../stories/index.mts';
import { Skeleton } from '../skeleton.tsx';

export const skeletonStories: Story[] = [
  defineStory({
    id: 'skeleton',
    group: 'Feedback',
    component: Skeleton,
    about: 'A grey placeholder bar while content loads. It is hidden from assistive technology, so mark the loading region busy.',
    controls: {
      width: text('12rem', { about: 'A CSS width.' }),
      height: text('1rem', { about: 'A CSS height.' }),
      shape: select(['text', 'rect', 'circle'], 'text', { about: 'The shape of the placeholder.' }),
    },
    presets: { circle: { shape: 'circle', width: '3rem', height: '3rem' }, block: { shape: 'rect', width: '100%', height: '8rem' } },
  }),
];
