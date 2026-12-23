/** @jsxImportSource solid-js */
import { For, type JSX } from 'solid-js';
import { action, boolean, defineStory, json, type Story, text } from '../../../stories/index.mts';
import { TagChip, TagChipAdd } from '../tag-chip.tsx';

function TagChipStory(props: { value: string; more: string[]; addLabel: string; disabled: boolean; onClick: () => void; onRemove: () => void }): JSX.Element {
  return (
    <div style={{ display: 'flex', 'flex-wrap': 'wrap', gap: '6px' }}>
      <TagChip value={props.value} disabled={props.disabled} onClick={props.onClick} onRemove={props.onRemove} />
      <For each={props.more}>{(tag) => <TagChip value={tag} />}</For>
      <TagChipAdd label={props.addLabel} disabled={props.disabled} onClick={props.onClick} />
    </div>
  );
}

export const tagChipStories: Story[] = [
  defineStory<unknown>({
    id: 'tag-chip',
    group: 'Content',
    component: TagChip,
    parts: [TagChipAdd],
    render: TagChipStory,
    about: 'One tag as a small chip. A tag keeps its tone on every page. onClick makes the text a button, and onRemove adds a remove button. TagChipAdd is the dashed chip that adds a tag.',
    controls: {
      value: text('retainer', { about: 'The tag. It picks the tone.' }),
      more: json(['wholesale', 'priority', 'invoice', 'spring sale'], { type: 'string[]', sample: true, about: 'the tags after the first one.' }),
      addLabel: text('Add tag', { sample: true, about: 'the label of the TagChipAdd.' }),
      onClick: action('onClick', { about: 'Called on a click on the text of the chip.' }),
      onRemove: action('onRemove', { about: 'Called on a click on the remove button.' }),
      disabled: boolean(false, { about: 'Turns the buttons off.' }),
    },
    presets: { 'long text': { value: 'spring campaign landing pages' }, disabled: { disabled: true } },
  }),
];
