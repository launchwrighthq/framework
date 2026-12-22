/** @jsxImportSource react */
import type { HTMLAttributes, ReactNode } from 'react';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/choice-tile.css';

export interface ChoiceTileProps extends HTMLAttributes<HTMLElement> {
  icon: ReactNode;
  label: ReactNode;
  /** `md` puts the icon over the label (default). `sm` is one row with the icon before the label. */
  size?: 'sm' | 'md' | undefined;
  /** The state of a tile that is on or off. It sets `aria-pressed`. */
  selected?: boolean | undefined;
  disabled?: boolean | undefined;
  /** An `input` that the tile stands for, such as a file input. The tile is then its label and takes no `onClick`. */
  children?: ReactNode;
}

/** A choice as a tile. It is a button, or the label of the `input` in its children. */
export function ChoiceTile({ icon, label, size, selected, disabled, children, className, onClick, ...rest }: ChoiceTileProps): ReactNode {
  const k = useKitClass('choice-tile');
  const classes = cx(k('root', size === 'sm' && 'sm', selected && 'selected'), className);
  const face = (
    <>
      <span className={k('icon')} aria-hidden="true">
        {icon}
      </span>
      <span className={k('label')}>{label}</span>
    </>
  );
  if (children) {
    return (
      <label {...rest} className={classes}>
        {children}
        {face}
      </label>
    );
  }
  return (
    <button {...rest} type="button" className={classes} aria-pressed={selected} disabled={disabled} onClick={onClick}>
      {face}
    </button>
  );
}

export interface ChoiceTileRowProps {
  /** The name of the group for assistive technology. */
  label?: string | undefined;
  /** The tiles in one row. Default 2. */
  columns?: number | undefined;
  children?: ReactNode;
  className?: string | undefined;
}

/** `ChoiceTile`s side by side, all of one width. */
export function ChoiceTileRow({ label, columns, children, className }: ChoiceTileRowProps): ReactNode {
  const k = useKitClass('choice-tile');
  return (
    <div role="group" aria-label={label} className={cx(k('row'), className)} style={columns === undefined ? undefined : { gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
      {children}
    </div>
  );
}
