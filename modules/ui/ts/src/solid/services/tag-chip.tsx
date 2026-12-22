/** @jsxImportSource solid-js */
import { Show, type JSX } from 'solid-js';
import Plus from 'lucide-solid/icons/plus';
import X from 'lucide-solid/icons/x';
import { tagTone } from '../../services/tag-tone.mts';
import { cx, useKitClass, useKitText } from './context.tsx';
import '../../services/kit-css/tag-chip.css';

export interface TagChipProps {
  /** The tag. It picks the tone, and it is the text of the chip when `label` is absent. */
  value: string;
  label?: string | undefined;
  /** Makes the text of the chip a button, for example to filter by the tag. */
  onClick?: (() => void) | undefined;
  onRemove?: (() => void) | undefined;
  /** The name of the remove button. Default `Remove <label>`. */
  removeLabel?: string | undefined;
  disabled?: boolean | undefined;
  class?: string | undefined;
}

/** One tag as a small chip. A tag has the same tone on every page. Its clicks do not reach the parent elements. */
export function TagChip(props: TagChipProps): JSX.Element {
  const k = useKitClass('tag-chip');
  const text = useKitText();
  const name = (): string => props.label ?? props.value;
  return (
    <span class={cx(k('root', tagTone(props.value)), props.class)} title={name()}>
      <Show when={props.onClick} fallback={<span class={k('label')}>{name()}</span>}>
        <button
          type="button"
          class={k('pick')}
          disabled={props.disabled}
          onClick={(event) => {
            event.stopPropagation();
            props.onClick?.();
          }}
        >
          {name()}
        </button>
      </Show>
      <Show when={props.onRemove}>
        <button
          type="button"
          class={k('remove')}
          aria-label={props.removeLabel ?? text.remove(name())}
          disabled={props.disabled}
          onClick={(event) => {
            event.stopPropagation();
            props.onRemove?.();
          }}
        >
          <X aria-hidden="true" />
        </button>
      </Show>
    </span>
  );
}

export interface TagChipAddProps {
  onClick: () => void;
  /** Default `Add tag`. */
  label?: string | undefined;
  disabled?: boolean | undefined;
  class?: string | undefined;
}

/** The dashed chip after a row of tags that adds one. */
export function TagChipAdd(props: TagChipAddProps): JSX.Element {
  const k = useKitClass('tag-chip');
  return (
    <button
      type="button"
      class={cx(k('add'), props.class)}
      disabled={props.disabled}
      onClick={(event) => {
        event.stopPropagation();
        props.onClick();
      }}
    >
      <Plus aria-hidden="true" />
      {props.label ?? 'Add tag'}
    </button>
  );
}
