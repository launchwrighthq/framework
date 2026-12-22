/** @jsxImportSource solid-js */
import { createSignal, createUniqueId, type JSX, Show } from 'solid-js';
import ChevronRight from 'lucide-solid/icons/chevron-right';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/collapsible.css';

export interface CollapsibleProps {
  title: JSX.Element;
  /** At the right end of the header, such as a count badge. It is part of the button, so it holds no control. */
  end?: JSX.Element;
  children?: JSX.Element;
  /** The state when the parent owns it. */
  open?: boolean | undefined;
  defaultOpen?: boolean | undefined;
  onOpenChange?: ((open: boolean) => void) | undefined;
  class?: string | undefined;
}

/** A section that folds: a header button with a chevron, and a panel that shows while it is open. */
export function Collapsible(props: CollapsibleProps): JSX.Element {
  const k = useKitClass('collapsible');
  const id = createUniqueId();
  const [own, setOwn] = createSignal(props.defaultOpen ?? false);
  const shown = (): boolean => props.open ?? own();
  const toggle = (): void => {
    const next = !shown();
    setOwn(next);
    props.onOpenChange?.(next);
  };
  return (
    <div class={cx(k('root'), props.class)}>
      <button type="button" class={k('trigger')} aria-expanded={shown() ? 'true' : 'false'} aria-controls={`${id}-panel`} onClick={toggle}>
        <ChevronRight class={k('chevron')} aria-hidden="true" />
        <span class={k('title')}>{props.title}</span>
        <Show when={props.end}>
          <span class={k('end')}>{props.end}</span>
        </Show>
      </button>
      <div id={`${id}-panel`} class={k('panel')} hidden={!shown()}>
        <div class={k('body')}>{props.children}</div>
      </div>
    </div>
  );
}
