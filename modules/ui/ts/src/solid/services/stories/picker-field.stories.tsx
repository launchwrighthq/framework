/** @jsxImportSource solid-js */
import MapPin from 'lucide-solid/icons/map-pin';
import type { JSX } from 'solid-js';
import { action, boolean, defineStory, select, type Story, text } from '../../../stories/index.mts';
import { PickerField } from '../picker-field.tsx';

interface PickerStoryProps {
  label: string;
  value: string;
  placeholder: string;
  icon: boolean;
  hint: string;
  error: string;
  size: 'sm' | 'md' | 'lg';
  open: boolean;
  disabled: boolean;
  onOpen: () => void;
}

function PickerFieldStory(props: PickerStoryProps): JSX.Element {
  return (
    <div style={{ 'max-width': '420px', margin: '0 auto' }}>
      <PickerField
        label={props.label}
        value={props.value}
        placeholder={props.placeholder}
        icon={props.icon ? <MapPin aria-hidden="true" /> : undefined}
        hint={props.hint}
        error={props.error}
        size={props.size}
        open={props.open}
        disabled={props.disabled}
        onOpen={props.onOpen}
      />
    </div>
  );
}

export const pickerFieldStories: Story[] = [
  defineStory<unknown>({
    id: 'picker-field',
    layout: 'fill',
    group: 'Inputs',
    component: PickerField,
    render: PickerFieldStory,
    about: 'A field that shows one picked value and opens the list of it, such as a Sheet. The caller owns that list and its open state.',
    controls: {
      label: text('City', { type: 'JSX.Element', about: 'The label above the field.' }),
      value: text('Lisbon', { type: 'JSX.Element', about: 'The picked value.' }),
      placeholder: text('Pick a city', { about: 'The text of the field without a value.' }),
      icon: boolean(true, { type: 'JSX.Element', about: 'An icon or a logo before the value.' }),
      hint: text('', { about: 'A line under the field.' }),
      error: text('', { about: 'An error message in the place of the hint.' }),
      size: select(['sm', 'md', 'lg'], 'md', { about: 'The height of the field.' }),
      open: boolean(false, { about: 'True while the list is open. It sets aria-expanded.' }),
      disabled: boolean(false, { about: 'Turns the field off.' }),
      onOpen: action('onOpen', { about: 'Called on a press.' }),
    },
    presets: { empty: { value: '', icon: false }, error: { value: '', error: 'Pick a city first.' }, large: { size: 'lg' }, disabled: { disabled: true } },
  }),
];
