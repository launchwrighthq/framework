/** @jsxImportSource solid-js */
import { children, type JSX, Show, splitProps } from 'solid-js';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/choice-tile.css';

export interface ChoiceTileProps extends JSX.HTMLAttributes<HTMLElement> {
  icon: JSX.Element;
  label: JSX.Element;
  /** `md` puts the icon over the label (default). `sm` is one row with the icon before the label. */
  size?: 'sm' | 'md' | undefined;
  /** The state of a tile that is on or off. It sets `aria-pressed`. */
  selected?: boolean | undefined;
  disabled?: boolean | undefined;
  /** An `input` that the tile stands for, such as a file input. The tile is then its label and takes no `onClick`. */
  children?: JSX.Element;
}

/** A choice as a tile. It is a button, or the label of the `input` in its children. */
export function ChoiceTile(props: ChoiceTileProps): JSX.Element {
  const k = useKitClass('choice-tile');
  const [local, rest] = splitProps(props, ['icon', 'label', 'size', 'selected', 'disabled', 'children', 'class', 'onClick']);
  const control = children(() => local.children);
  const classes = (): string => cx(k('root', local.size === 'sm' && 'sm', local.selected && 'selected'), local.class);
  const face = (): JSX.Element => (
    <>
      <span class={k('icon')} aria-hidden="true">
        {local.icon}
      </span>
      <span class={k('label')}>{local.label}</span>
    </>
  );
  return (
    <Show
      when={control()}
      fallback={
        <button {...(rest as JSX.ButtonHTMLAttributes<HTMLButtonElement>)} type="button" class={classes()} aria-pressed={local.selected} disabled={local.disabled} onClick={local.onClick}>
          {face()}
        </button>
      }
    >
      <label {...(rest as JSX.LabelHTMLAttributes<HTMLLabelElement>)} class={classes()}>
        {control()}
        {face()}
      </label>
    </Show>
  );
}

export interface ChoiceTileRowProps {
  /** The name of the group for assistive technology. */
  label?: string | undefined;
  /** The tiles in one row. Default 2. */
  columns?: number | undefined;
  children?: JSX.Element;
  class?: string | undefined;
}

/** `ChoiceTile`s side by side, all of one width. */
export function ChoiceTileRow(props: ChoiceTileRowProps): JSX.Element {
  const k = useKitClass('choice-tile');
  return (
    <div role="group" aria-label={props.label} class={cx(k('row'), props.class)} style={props.columns === undefined ? undefined : { 'grid-template-columns': `repeat(${props.columns}, minmax(0, 1fr))` }}>
      {props.children}
    </div>
  );
}
