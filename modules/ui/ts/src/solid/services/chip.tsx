/** @jsxImportSource solid-js */
import { type JSX, Match, Show, splitProps, Switch } from 'solid-js';
import { linkState } from '../../services/link-state.mts';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/chip.css';

export interface ChipProps extends Omit<JSX.HTMLAttributes<HTMLElement>, 'children'> {
  label: JSX.Element;
  /** The height: `md` is 32 px (default), `sm` is 24 px. */
  size?: 'sm' | 'md' | undefined;
  /** The state of a chip that is on or off, such as a filter. A button gets `aria-pressed`, and a link gets `aria-current`. */
  selected?: boolean | undefined;
  /** Before the label, such as an icon or a small picture. */
  icon?: JSX.Element;
  /** After the label, such as a chevron or a count. */
  end?: JSX.Element;
  /** Makes the chip a link. Without `href` and `onClick` the chip is plain text. */
  href?: string | undefined;
  target?: string | undefined;
  rel?: string | undefined;
  disabled?: boolean | undefined;
  /** Adds the class `lw-chip--<skin>`, which the CSS of the product styles. */
  skin?: string | undefined;
}

/** A short label in a pill: a filter that is on or off, a link, or plain text. */
export function Chip(props: ChipProps): JSX.Element {
  const k = useKitClass('chip');
  const [local, rest] = splitProps(props, ['label', 'size', 'selected', 'icon', 'end', 'href', 'target', 'rel', 'disabled', 'skin', 'class', 'onClick']);
  const live = (): boolean => local.href !== undefined || local.onClick !== undefined;
  const classes = (): string => cx(k('root', local.size === 'sm' && 'sm', live() && 'live', local.selected && 'selected', local.skin), local.class);
  const content = (): JSX.Element => (
    <>
      <Show when={local.icon}>{(icon) => <span class={k('icon')}>{icon()}</span>}</Show>
      <span class={k('label')}>{local.label}</span>
      <Show when={local.end}>{(end) => <span class={k('end')}>{end()}</span>}</Show>
    </>
  );
  return (
    <Switch
      fallback={
        <span {...rest} class={classes()}>
          {content()}
        </span>
      }
    >
      <Match when={local.href}>
        {(href) => (
          <a
            {...(rest as JSX.AnchorHTMLAttributes<HTMLAnchorElement>)}
            {...linkState({ href: href(), target: local.target, rel: local.rel }, local.disabled)}
            class={classes()}
            aria-current={local.selected ? 'true' : undefined}
            onClick={local.disabled ? undefined : local.onClick}
          >
            {content()}
          </a>
        )}
      </Match>
      <Match when={local.onClick}>
        <button {...(rest as JSX.ButtonHTMLAttributes<HTMLButtonElement>)} type="button" class={classes()} aria-pressed={local.selected} disabled={local.disabled} onClick={local.onClick}>
          {content()}
        </button>
      </Match>
    </Switch>
  );
}
