/** @jsxImportSource solid-js */
import { type JSX, Show } from 'solid-js';
import { action, boolean, defineStory, json, number, type Story, text } from '../../../stories/index.mts';
import { nextPeople, searchPeople } from '../../../stories/services/sample-people.mts';
import { SearchableSelect, type SearchOption } from '../searchable-select.tsx';
import { type Controlled, controlledValue } from './panel.mts';

const COUNTRIES: SearchOption[] = [
  { value: 'ch', label: 'Switzerland', keywords: ['CH'] },
  { value: 'de', label: 'Germany', keywords: ['DE'] },
  { value: 'fr', label: 'France', keywords: ['FR'] },
  { value: 'it', label: 'Italy', keywords: ['IT'] },
  { value: 'es', label: 'Spain', keywords: ['ES'], disabled: true },
];

const REGIONS: SearchOption[] = [
  { value: 'fra', label: 'Frankfurt', group: 'Europe', note: '12 ms, 3 zones' },
  { value: 'zrh', label: 'Zurich', group: 'Europe', note: '15 ms, 2 zones' },
  { value: 'par', label: 'Paris', group: 'Europe', note: 'No free capacity', disabled: true },
  { value: 'iad', label: 'Virginia', group: 'North America', note: '92 ms, 6 zones' },
  { value: 'pdx', label: 'Oregon', group: 'North America', note: '148 ms, 4 zones' },
  { value: 'sin', label: 'Singapore', group: 'Asia', note: '171 ms, 3 zones' },
];

type Value = string | string[] | null;

interface SearchStoryProps {
  label: string;
  options: SearchOption[];
  multiple: boolean;
  maxChips: number;
  search: boolean;
  placeholder: string;
  emptyText: string;
  disabled: boolean;
}

const listOf = (value: Value): string[] => (Array.isArray(value) ? value : value ? [value] : []);

function SearchableSelectStory(props: Controlled<Value, SearchStoryProps>): JSX.Element {
  const [value, change] = controlledValue(props);
  const shared = () => ({
    label: props.label,
    options: props.options,
    placeholder: props.placeholder,
    emptyText: props.emptyText,
    disabled: props.disabled,
    ...(props.search ? { search: searchPeople, onEndReached: nextPeople } : {}),
  });
  return (
    <Show when={props.multiple} fallback={<SearchableSelect {...shared()} value={listOf(value())[0] ?? null} onChange={change} />}>
      <SearchableSelect {...shared()} multiple maxChips={props.maxChips} value={listOf(value())} onChange={change} />
    </Show>
  );
}

export const searchableSelectStories: Story[] = [
  defineStory<unknown>({
    id: 'searchable-select',
    layout: 'fill',
    group: 'Inputs',
    component: SearchableSelect,
    render: SearchableSelectStory,
    about:
      'A field that opens a list with a search field, for one value or for several as chips. The arrow keys move, Enter chooses, Escape closes, and Backspace in the empty search field removes the last chip.',
    controls: {
      label: text('Country', { about: 'The label above the field.' }),
      options: json(COUNTRIES, { type: 'SearchOption[]', about: 'The options: value, label, keywords, group, icon, note, count and disabled.' }),
      value: json(null, { type: 'string | null | string[]', about: 'The chosen value. With multiple it is a list.' }),
      multiple: boolean(false, { about: 'Takes several values, each one as a chip.' }),
      maxChips: number(2, { min: 1, max: 6, about: 'How many chips show with multiple. The others fold into one +N chip.' }),
      search: boolean(false, {
        type: '(query, signal) => Promise<SearchOption[]>',
        about: 'Reads the options from a server. The story answers after 600 ms, and onEndReached reads the next page.',
      }),
      placeholder: text('Choose a country', { about: 'The text in the empty field.' }),
      emptyText: text('No match', { about: 'The text of an empty result.' }),
      disabled: boolean(false, { about: 'Turns the field off.' }),
      onChange: action('onChange', { about: 'Called with the chosen value, or with the list of values.' }),
    },
    presets: {
      chosen: { value: 'de' },
      multiple: { multiple: true, value: ['de', 'ch', 'fr', 'it'] },
      groups: { label: 'Region', options: REGIONS, value: 'fra', placeholder: 'Choose a region' },
      'server search': { label: 'Owner', options: [], search: true, placeholder: 'Choose a person' },
      empty: { options: [] },
      disabled: { disabled: true, value: 'ch' },
    },
  }),
];
