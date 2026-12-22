import { defineStory, json, type Story, text } from '../../../stories/index.mts';
import { DetailList } from '../detail-list.tsx';

export const detailListStories: Story[] = [
  defineStory({
    id: 'detail-list',
    layout: 'fill',
    group: 'Content',
    component: DetailList,
    about: 'Label and value rows of one record. A row without a value says so, and a narrow list puts each label over its value.',
    controls: {
      items: json(
        [
          { label: 'Email', value: 'billing@northwind.example' },
          { label: 'VAT number', value: 'DE 288 114 902' },
          { label: 'Phone', value: '' },
        ],
        { type: 'DetailItem[]', about: 'The rows: label and value.' },
      ),
      emptyText: text('Not set', { about: 'The text of a row without a value.' }),
    },
    presets: { 'one row': { items: [{ label: 'Owner', value: 'Dana Novak' }] } },
  }),
];
