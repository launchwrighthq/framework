/** @jsxImportSource solid-js */
import { type Accessor, children, createEffect, type JSX, onCleanup, Show, splitProps } from 'solid-js';
import { BusyMachine } from '../../services/machines/busy.mts';
import { cx, useKitClass } from './context.tsx';
import { bindKitMachine } from './machine.mts';
import '../../services/kit-css/button.css';

export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'link' | 'danger';

/** The `icon` sizes are squares of 36, 32 and 24 px for one icon. Give such a button an `aria-label`. */
export type ButtonSize = 'xs' | 'sm' | 'md' | 'lg' | 'icon' | 'icon-sm' | 'icon-xs';

export interface ButtonProps extends JSX.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant | undefined;
  size?: ButtonSize;
  /**
   * Marks the button busy (`aria-busy`) and blocks clicks at once. The spinner shows after 200 ms
   * and stays 400 ms at least. The width of the button does not change.
   */
  loading?: boolean | undefined;
  /** A leading icon, such as `<Plus />` of `lucide-solid` on a create action. */
  icon?: JSX.Element;
  /** Renders a link (`<a>`) to this address with the look of the button. */
  href?: string | undefined;
  /** The `target` of the link. */
  target?: string | undefined;
  /** The `rel` of the link. */
  rel?: string | undefined;
}

/** True while the spinner of a button shows. */
function createBusy(loading: Accessor<boolean>): Accessor<boolean> {
  const m = new BusyMachine();
  const state = bindKitMachine(m);
  createEffect(() => m.update(loading()));
  onCleanup(() => m.stop());
  return () => state().shown;
}

/** The click handler of a link that is off. */
const ignore = (): void => undefined;

export function Button(props: ButtonProps): JSX.Element {
  const k = useKitClass('button');
  const [local, rest] = splitProps(props, ['variant', 'size', 'loading', 'icon', 'href', 'target', 'rel', 'class', 'type', 'disabled', 'children']);
  const icon = children(() => local.icon);
  const shown = createBusy(() => local.loading === true);
  const busy = () => local.loading === true || shown();
  const off = () => local.disabled === true || busy();
  const square = () => local.size?.startsWith('icon') === true;
  const look = () => shown() && (square() ? 'busy' : !icon.toArray().some(Boolean) && 'busy-lead');
  const classes = () => cx(k('root', local.variant ?? 'primary', local.size ?? 'md', look()), local.class);
  const content = (): JSX.Element => (
    <>
      <Show when={shown()}>
        <span class={k('spinner')} aria-hidden="true" />
      </Show>
      <Show when={!shown() || square()}>{icon()}</Show>
      {local.children}
    </>
  );
  const link = rest as unknown as JSX.AnchorHTMLAttributes<HTMLAnchorElement>;
  // A link has no disabled state: without an address it takes no focus and goes nowhere.
  return (
    <Show
      when={local.href !== undefined}
      fallback={
        <button {...rest} class={classes()} aria-busy={busy() ? 'true' : undefined} type={local.type ?? 'button'} disabled={off()}>
          {content()}
        </button>
      }
    >
      <a
        {...link}
        class={classes()}
        aria-busy={busy() ? 'true' : undefined}
        role={off() ? 'link' : link.role}
        aria-disabled={off() ? 'true' : undefined}
        href={off() ? undefined : local.href}
        target={local.target}
        rel={local.rel}
        onClick={off() ? ignore : link.onClick}
      >
        {content()}
      </a>
    </Show>
  );
}
