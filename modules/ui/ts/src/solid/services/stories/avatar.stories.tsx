/** @jsxImportSource solid-js */
import { defineStory, select, type Story, text } from '../../../stories/index.mts';
import { Avatar } from '../avatar.tsx';

export const avatarStories: Story[] = [
  defineStory({
    id: 'avatar',
    group: 'Content',
    component: Avatar,
    about: 'The picture of a person or a thing. Without an image it shows the initials, and the name is its text alternative.',
    controls: {
      name: text('Ada Lovelace', { about: 'The person or thing. It is the text alternative of the image.' }),
      src: text('', { about: 'The image URL. Empty, or an image that does not load, shows the initials.' }),
      size: select(['xs', 'sm', 'md', 'lg'], 'md', { about: '24, 32, 40 or 56 px.' }),
      referrerPolicy: select(['', 'no-referrer', 'origin'], '', { about: 'The referrer that the image request sends.' }),
    },
    presets: { 'extra small': { size: 'xs' }, small: { size: 'sm' }, large: { size: 'lg', name: 'Grace Hopper' }, 'one name': { name: 'Plato' }, 'broken image': { src: 'data:image/png;base64,AA==' } },
  }),
];
