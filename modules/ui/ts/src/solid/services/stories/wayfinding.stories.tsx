/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import { action, defineStory, json, number, type Story, text } from '../../../stories/index.mts';
import { Breadcrumb, type Crumb, Pager, Stepper } from '../wayfinding.tsx';
import { controlled } from './panel.mts';

const CRUMBS: Crumb[] = [
  { label: 'Home', href: '#home' },
  { label: 'Projects', href: '#projects' },
  { label: 'Website redesign' },
];

interface PagerStoryProps {
  page: number;
  pages: number;
  label: string;
  previousLabel: string;
  nextLabel: string;
  pageLabel: string;
  onChange: (page: number) => void;
}

function PagerStory(props: PagerStoryProps): JSX.Element {
  const [page, change] = controlled(
    () => props.page,
    (next) => props.onChange(next),
  );
  return <Pager {...props} page={page()} onChange={change} />;
}

export const wayfindingStories: Story[] = [
  defineStory({
    id: 'breadcrumb',
    group: 'Navigation',
    component: Breadcrumb,
    about: 'A trail of links to the parents of the page. The last item is the current page and has no link.',
    controls: {
      items: json(CRUMBS, { type: 'Crumb[]', about: 'The crumbs: label and href.' }),
      label: text('Breadcrumb', { about: 'The name of the navigation landmark.' }),
    },
    presets: {
      'one level': { items: [{ label: 'Home' }] },
      'long text': { items: [...CRUMBS.slice(0, 2), { label: 'Website redesign for the spring campaign, second round' }] },
    },
  }),
  defineStory<unknown>({
    id: 'pager',
    group: 'Navigation',
    component: Pager,
    render: PagerStory,
    about: 'Page numbers with the first, the last and the neighbours of the current page, and previous and next buttons.',
    controls: {
      page: number(4, { min: 1, max: 500, about: 'The current page, from 1.' }),
      pages: number(12, { min: 1, max: 500, about: 'The count of pages.' }),
      label: text('Invoice pages', { about: 'The name of the navigation landmark.' }),
      previousLabel: text('Previous', { about: 'The label of the previous button.' }),
      nextLabel: text('Next', { about: 'The label of the next button.' }),
      pageLabel: text('Page {page}', { about: 'The accessible name of a page button. {page} is the number.' }),
      onChange: action('onChange', { about: 'Called with the chosen page.' }),
    },
    presets: { first: { page: 1 }, last: { page: 12 }, 'one page': { page: 1, pages: 1 } },
  }),
  defineStory({
    id: 'stepper',
    layout: 'fill',
    group: 'Navigation',
    component: Stepper,
    about: 'The steps of a flow. Done steps are marked, and the current step is announced as the current step.',
    controls: {
      steps: json(['Account', 'Plan', 'Payment', 'Done'], { type: 'JSX.Element[]', about: 'The step labels.' }),
      current: number(1, { min: 0, max: 20, about: 'The index of the current step, from 0.' }),
      label: text('Sign-up steps', { about: 'The name of the list for assistive technology.' }),
    },
    presets: { start: { current: 0 }, done: { current: 4 } },
  }),
];
