import { boolean, defineStory, json, number, select, type Story, text } from '@launchwrighthq/ui/stories';
import type { ReactNode } from 'react';
import { FunnelChart, type FunnelChartProps, type FunnelOption, FunnelPicker, type FunnelPickerProps, type FunnelStep } from '../funnel-chart.tsx';
import { FORMAT_CONTROL, type FormatName, formatOf, sentenceOf, withoutEmpty } from './chart-samples.mts';
import { StoryConsole } from './story-console.tsx';

const STEPS: FunnelStep[] = [
  { key: 'visit', label: 'Visited', value: 12_400 },
  { key: 'register', label: 'Registered', value: 4960 },
  { key: 'cart', label: 'Filled a cart', value: 1860 },
  { key: 'order', label: 'Ordered', value: 930 },
];

const COMPARED: FunnelStep[] = [
  { key: 'visit', label: 'Visited', value: 12_400, prior: 11_800 },
  { key: 'register', label: 'Registered', value: 4960, prior: 5120, hint: 'Counts a person once.' },
  { key: 'cart', label: 'Filled a cart', value: 1860, prior: 1700 },
  { key: 'order', label: 'Ordered', value: 930, prior: 810, hint: 'Paid orders only.' },
];

const LONG_STEPS: FunnelStep[] = [
  { key: 'open', label: 'Opened the page of the offer', value: 8200 },
  { key: 'address', label: 'Saved an address and a phone number', value: 3100 },
  { key: 'collect', label: 'Collected the order in a store', value: 640 },
];

const EIGHT_STEPS: FunnelStep[] = [9000, 7400, 6100, 4300, 2800, 1500, 420, 0].map((value, i) => ({ key: `step-${i + 1}`, label: `Step ${i + 1}`, value }));

const RETURN_STEPS: FunnelStep[] = [
  { key: 'mail', label: 'Got a reminder', value: 3200 },
  { key: 'open', label: 'Opened it', value: 1440 },
  { key: 'order', label: 'Ordered again', value: 288 },
];

const FUNNELS: FunnelOption[] = [
  { key: 'first', label: 'First order', steps: STEPS },
  { key: 'again', label: 'Second order', steps: RETURN_STEPS },
];

interface SampleProps {
  formatValue: FormatName;
  compareSentence: string;
  /** The width of the box in pixels. */
  width: number;
}

const CHART_CONTROLS = {
  formatValue: FORMAT_CONTROL,
  height: number(160, { min: 80, max: 400, about: 'The height of the shapes in pixels while the funnel runs from left to right.' }),
  locale: select(['en', 'de', 'fr', 'ja'], 'en', { type: 'string', about: 'The locale of the shares.' }),
  compareSentence: text('', {
    type: '(change: string) => string',
    about: 'The change of a step in words, in its tooltip. This story puts the change in place of {change}. An empty text gives the default sentence.',
  }),
  loading: boolean(false, { about: 'The read has not answered: a funnel placeholder takes the place of the chart.' }),
  emptyText: text('No data in this range.', { about: 'The text of the empty state.' }),
  width: number(720, { min: 280, max: 1200, about: 'Of the sample: the widest that the box gets in pixels. Below 480 the funnel runs from top to bottom.' }),
};

/** The function props of a funnel from the panel values. */
function functionProps({ formatValue, compareSentence }: SampleProps): Pick<FunnelChartProps, 'formatValue' | 'compareSentence'> {
  const sentence = sentenceOf(compareSentence);
  return { formatValue: formatOf(formatValue), ...(sentence === undefined ? {} : { compareSentence: sentence }) };
}

function FunnelChartStory({ formatValue, compareSentence, width, ...props }: Omit<FunnelChartProps, keyof SampleProps> & SampleProps): ReactNode {
  return (
    <div style={{ maxWidth: width }}>
      <FunnelChart {...withoutEmpty(props)} {...functionProps({ formatValue, compareSentence, width })} />
    </div>
  );
}

type FunnelPickerStoryProps = Omit<FunnelPickerProps, keyof SampleProps> & SampleProps & { saved: string };

function FunnelPickerStory({ formatValue, compareSentence, width, saved, ...props }: FunnelPickerStoryProps): ReactNode {
  // The key starts a new console, because StoryConsole keeps the answer of its first render.
  return (
    <StoryConsole key={saved} answer={({ path }) => (path.startsWith('/preferences/') ? { key: `funnel.${props.id}`, value: saved || null } : undefined)}>
      <div style={{ maxWidth: width }}>
        <FunnelPicker {...withoutEmpty(props)} {...functionProps({ formatValue, compareSentence, width })} />
      </div>
    </StoryConsole>
  );
}

export const funnelChartStories: Story[] = [
  defineStory<unknown>({
    id: 'funnel-chart',
    group: 'Charts',
    component: FunnelChart,
    render: FunnelChartStory,
    from: '@launchwrighthq/console/react/charts',
    layout: 'fill',
    about: 'A conversion funnel: the first step as a large figure, then one shape per later step. The tooltip of a step gives its count, its shares and its change. A step that counts more than the step before is a data error, and an alert takes the place of the chart.',
    controls: {
      steps: json(STEPS, { type: 'FunnelStep[]', about: 'The steps in order: key, label, value, prior and hint.' }),
      label: text('From visit to order', { about: 'The name of the chart for assistive technology.' }),
      ...CHART_CONTROLS,
    },
    presets: {
      compare: { steps: COMPARED, compareSentence: '{change} against the prior 7 days' },
      narrow: { width: 360, steps: COMPARED },
      'two steps': { steps: STEPS.slice(0, 2) },
      'eight steps to 0': { steps: EIGHT_STEPS },
      'long labels': { steps: LONG_STEPS },
      loading: { loading: true },
      'first step of 0': { steps: STEPS.map((step) => ({ ...step, value: 0 })) },
      'data error': { steps: STEPS.map((step) => (step.key === 'cart' ? { ...step, value: 5200 } : step)) },
    },
  }),
  defineStory<unknown>({
    id: 'funnel-picker',
    group: 'Charts',
    component: FunnelPicker,
    render: FunnelPickerStory,
    from: '@launchwrighthq/console/react/charts',
    layout: 'fill',
    about: 'Several funnels in one card, with a select over the chart of the picked one. The console saves the choice as a preference of the operator. One funnel has no select. This story saves nothing.',
    controls: {
      id: text('sales', { about: 'The id of the saved choice, unique in the console: lower case letters, digits, dots, underscores and hyphens.' }),
      funnels: json(FUNNELS, { type: 'FunnelOption[]', about: 'The funnels in the order of the select: key, label and steps.' }),
      label: text('Orders', { about: 'The name of the set. The name of the chart adds the picked funnel.' }),
      ...CHART_CONTROLS,
      saved: text('', { about: 'Of the sample: the key of the funnel in the saved preference. An empty text is no saved choice.' }),
    },
    presets: {
      'saved choice': { saved: 'again' },
      'saved funnel is gone': { saved: 'removed' },
      'one funnel': { funnels: FUNNELS.slice(0, 1) },
      narrow: { width: 360 },
      loading: { loading: true },
      empty: { funnels: [] },
    },
  }),
];
