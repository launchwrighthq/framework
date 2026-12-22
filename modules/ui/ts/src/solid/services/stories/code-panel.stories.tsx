/** @jsxImportSource solid-js */
import { defineStory, json, type Story, text } from '../../../stories/index.mts';
import { type CodeTab, CodePanel } from '../code-panel.tsx';

const TABS: CodeTab[] = [
  { id: 'curl', label: 'curl', code: 'curl https://api.example.com/v1/invoices \\\n  -H "Authorization: Bearer $API_TOKEN"' },
  { id: 'node', label: 'Node', code: "const res = await fetch('https://api.example.com/v1/invoices', {\n  headers: { Authorization: `Bearer ${token}` },\n});" },
  { id: 'python', label: 'Python', code: "requests.get('https://api.example.com/v1/invoices', headers=headers)" },
];

export const codePanelStories: Story[] = [
  defineStory({
    id: 'code-panel',
    layout: 'fill',
    group: 'Content',
    component: CodePanel,
    about: 'A block of code with its name and a copy button. With tabs it shows one text at a time, and the copy button takes the open one.',
    controls: {
      code: text('curl https://api.example.com/v1/invoices \\\n  -H "Authorization: Bearer $API_TOKEN"', { about: 'The code text.', multiline: true }),
      label: text('curl', { about: 'The name of the block. With tabs only assistive technology reads it.' }),
      tabs: json([], { type: 'CodeTab[]', about: 'The texts: id, label and code. Empty: one panel without tabs.' }),
      copyLabel: text('Copy', { about: 'The label of the copy button.' }),
      copiedLabel: text('Copied', { about: 'The label of the copy button after a copy.' }),
    },
    presets: { tabs: { label: 'List the invoices', tabs: TABS }, json: { label: 'JSON', code: '{\n  "id": "inv_42",\n  "total": 1280,\n  "currency": "EUR",\n  "status": "paid"\n}' } },
  }),
];
