import { defineStory, json, type Story, text } from '../../../stories/index.mts';
import { DetailHead } from '../detail-head.tsx';

export const detailHeadStories: Story[] = [
  defineStory({
    id: 'detail-head',
    layout: 'fill',
    group: 'Content',
    component: DetailHead,
    about: 'The head of one record: an avatar, the name with its badges, an action, then short facts.',
    controls: {
      title: text('Northwind Studio', { about: 'The name of the record.' }),
      beside: text('Active', { type: 'JSX.Element', about: 'Badges under the title.' }),
      facts: json([{ label: 'Client ID', value: 'cl_8213', copy: 'cl_8213' }, { label: 'Owner', value: 'Dana Novak' }], { type: 'DetailFact[]', about: 'The facts: label, value, copy and copyLabel.' }),
    },
    presets: { 'no facts': { facts: [] } },
  }),
];
