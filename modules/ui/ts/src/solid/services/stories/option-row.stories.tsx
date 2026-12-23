/** @jsxImportSource solid-js */
import Bell from 'lucide-solid/icons/bell';
import Globe from 'lucide-solid/icons/globe';
import type { JSX } from 'solid-js';
import { action, boolean, defineStory, select, type Story, text } from '../../../stories/index.mts';
import { Toggle } from '../check-inputs.tsx';
import { OptionRow, type OptionRowKind, OptionRows } from '../option-row.tsx';
import { panelSignal } from './panel.mts';

interface OptionStoryProps {
  label: string;
  kind: OptionRowKind;
  value: string;
  disabled: boolean;
  onPick: () => void;
}

function Choices(props: OptionStoryProps): JSX.Element {
  const [picked, pick] = panelSignal(() => props.label);
  const choose = (next: string): void => {
    pick(next);
    props.onPick();
  };
  return (
    <OptionRows label="Language" kind="choice">
      <OptionRow label={props.label} value={props.value} selected={picked() === props.label} disabled={props.disabled} onPick={() => choose(props.label)} />
      <OptionRow label="Deutsch" selected={picked() === 'Deutsch'} onPick={() => choose('Deutsch')} />
      <OptionRow label="Español" selected={picked() === 'Español'} onPick={() => choose('Español')} />
    </OptionRows>
  );
}

function Settings(props: OptionStoryProps): JSX.Element {
  const [on, setOn] = panelSignal(() => true);
  return (
    <OptionRows label="Settings">
      <OptionRow kind={props.kind} lead={<Globe />} label={props.label} value={props.value} disabled={props.disabled} onPick={props.onPick} />
      <OptionRow lead={<Bell />} label="Notifications" control={<Toggle label={<span style={{ position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', 'clip-path': 'inset(50%)' }}>Notifications</span>} checked={on()} onChange={setOn} />} />
      <OptionRow kind="action" label="Sign out" danger onPick={props.onPick} />
    </OptionRows>
  );
}

function OptionRowStory(props: OptionStoryProps): JSX.Element {
  return <div style={{ 'max-width': '420px', margin: '0 auto' }}>{props.kind === 'choice' ? <Choices {...props} /> : <Settings {...props} />}</div>;
}

export const optionRowStories: Story[] = [
  defineStory<unknown>({
    id: 'option-row',
    layout: 'fill',
    group: 'Inputs',
    component: OptionRow,
    parts: [OptionRows],
    render: OptionRowStory,
    about: 'One row of a list of options or settings. A choice row is a radio, an open row leads to more, an action row does something, and a text row only states a fact. OptionRows is the framed list of them.',
    controls: {
      label: text('English', { type: 'JSX.Element', about: 'The text of the first row.' }),
      kind: select(['choice', 'open', 'action', 'text'], 'choice', { type: 'OptionRowKind', about: 'What a press on the row does.' }),
      value: text('', { type: 'JSX.Element', about: 'At the right end, such as the current setting.' }),
      disabled: boolean(false, { about: 'Turns the first row off.' }),
      onPick: action('onPick', { about: 'Called on each press.' }),
    },
    presets: {
      settings: { kind: 'open', label: 'Language', value: 'English' },
      fact: { kind: 'text', label: 'Version', value: '2.4.1' },
      disabled: { kind: 'open', label: 'Language', value: 'English', disabled: true },
    },
  }),
];
