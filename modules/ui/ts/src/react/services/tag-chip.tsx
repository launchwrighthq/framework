/** @jsxImportSource react */
import type { ReactNode } from 'react';
import Plus from 'lucide-react/icons/plus';
import X from 'lucide-react/icons/x';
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
  className?: string | undefined;
}

/** One tag as a small chip. A tag has the same tone on every page. Its clicks do not reach the parent elements. */
export function TagChip({ value, label, onClick, onRemove, removeLabel, disabled, className }: TagChipProps): ReactNode {
  const k = useKitClass('tag-chip');
  const text = useKitText();
  const name = label ?? value;
  return (
    <span className={cx(k('root', tagTone(value)), className)} title={name}>
      {onClick ? (
        <button
          type="button"
          className={k('pick')}
          disabled={disabled}
          onClick={(event) => {
            event.stopPropagation();
            onClick();
          }}
        >
          {name}
        </button>
      ) : (
        <span className={k('label')}>{name}</span>
      )}
      {onRemove ? (
        <button
          type="button"
          className={k('remove')}
          aria-label={removeLabel ?? text.remove(name)}
          disabled={disabled}
          onClick={(event) => {
            event.stopPropagation();
            onRemove();
          }}
        >
          <X aria-hidden="true" />
        </button>
      ) : null}
    </span>
  );
}

export interface TagChipAddProps {
  onClick: () => void;
  /** Default `Add tag`. */
  label?: string | undefined;
  disabled?: boolean | undefined;
  className?: string | undefined;
}

/** The dashed chip after a row of tags that adds one. */
export function TagChipAdd({ onClick, label, disabled, className }: TagChipAddProps): ReactNode {
  const k = useKitClass('tag-chip');
  return (
    <button
      type="button"
      className={cx(k('add'), className)}
      disabled={disabled}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
    >
      <Plus aria-hidden="true" />
      {label ?? 'Add tag'}
    </button>
  );
}
