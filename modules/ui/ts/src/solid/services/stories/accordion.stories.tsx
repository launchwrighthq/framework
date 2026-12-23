/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import { action, boolean, defineStory, json, select, type Story } from '../../../stories/index.mts';
import { Accordion, type AccordionItem } from '../accordion.tsx';

const ITEMS = [
  { id: 'returns', title: 'How do I return an item?', content: 'Open the order and choose Return. You get a label by email.' },
  { id: 'refund', title: 'When do I get the refund?', content: 'Two working days after the item is back.' },
  { id: 'gift', title: 'Can I return a gift?', content: 'Yes. The refund goes to a voucher.' },
];

interface AccordionStoryProps {
  items: AccordionItem[];
  multiple: boolean;
  headingLevel: '2' | '3' | '4';
  onOpenChange: (open: string[]) => void;
}

const LEVELS = { '2': 2, '3': 3, '4': 4 } as const;

function AccordionStory(props: AccordionStoryProps): JSX.Element {
  return <Accordion items={props.items} multiple={props.multiple} defaultOpen={['returns']} headingLevel={LEVELS[props.headingLevel]} onOpenChange={props.onOpenChange} />;
}

export const accordionStories: Story[] = [
  defineStory<unknown>({
    id: 'accordion',
    layout: 'fill',
    group: 'Content',
    component: Accordion,
    render: AccordionStory,
    about: 'A stack of sections that fold. One is open at a time, or any number with multiple. The up and down arrows, Home and End move between the headers.',
    controls: {
      items: json(ITEMS, { type: 'AccordionItem[]', about: 'The sections: id, title, content, end and disabled.' }),
      multiple: boolean(false, { about: 'Keeps the other items open when one opens.' }),
      headingLevel: select(['2', '3', '4'], '3', { about: 'The heading level of each header, for the outline of the page.' }),
      onOpenChange: action('onOpenChange', { about: 'Called with the ids of the open items.' }),
    },
    presets: {
      multiple: { multiple: true },
      counts: { items: ITEMS.map((item, index) => ({ ...item, end: String(index + 1) })) },
      disabled: { items: ITEMS.map((item, index) => ({ ...item, disabled: index === 1 })) },
    },
  }),
];
