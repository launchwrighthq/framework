/** @jsxImportSource solid-js */
import Info from 'lucide-solid/icons/info';
import { createEffect, createMemo, createUniqueId, type JSX, onCleanup } from 'solid-js';
import { LATE_FOCUS } from '../../services/focus.mts';
import { applyKey } from '../../services/machines/machine.mts';
import { TooltipMachine } from '../../services/machines/overlay.mts';
import { type PlacementSide, placePanel, TOOLTIP_GAP } from '../../services/placement.mts';
import { cx, useKitClass } from './context.tsx';
import { bindKitMachine } from './machine.mts';
import '../../services/kit-css/tooltip.css';

/** The props a Tooltip gives its trigger. Spread them on the focusable element. */
export interface TooltipTriggerProps {
  'aria-describedby': string;
  onFocus: () => void;
  onBlur: () => void;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onKeyDown: (event: KeyboardEvent) => void;
}

export interface TooltipProps {
  content: string;
  /** Renders the trigger with the props that link it to the tooltip. */
  children: (trigger: TooltipTriggerProps) => JSX.Element;
  class?: string;
  /** Shows the tooltip only when this returns true at the moment it would open. */
  when?: () => boolean;
  /** The side of the trigger to try first. The tooltip flips when the side has no room. Default `top`. */
  side?: PlacementSide | undefined;
  /** The space between the trigger and the tooltip, in px. Default 6. */
  gap?: number | undefined;
}

/**
 * A tooltip (`role="tooltip"`) that describes its trigger. It shows in the top layer on hover, on
 * focus and on a tap. Escape, a second tap and a press outside hide it.
 */
export function Tooltip(props: TooltipProps): JSX.Element {
  const k = useKitClass('tooltip');
  const id = createUniqueId();
  const m = new TooltipMachine(() => props.when);
  const state = bindKitMachine(m);
  // An empty text draws no bubble: a cell that waits for its hover time gives none yet.
  const open = createMemo(() => state().open && props.content !== '');
  let root: HTMLSpanElement | undefined;
  let bubble: HTMLSpanElement | undefined;
  createEffect(() => {
    const anchor = root?.firstElementChild;
    if (open() && anchor && bubble) onCleanup(placePanel(anchor, bubble, { side: props.side ?? 'top', align: 'center', gap: props.gap ?? TOOLTIP_GAP }));
  });
  createEffect(() => {
    if (!open()) return;
    const outside = (event: Event): void => {
      if (root && event.target instanceof Node && !root.contains(event.target)) m.hide();
    };
    // The pointer can open a tooltip while the focus is elsewhere, so the trigger alone misses the key.
    const onKeyDown = (event: KeyboardEvent): void => void m.key(event.key);
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', onKeyDown, true);
    onCleanup(() => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', onKeyDown, true);
    });
  });
  const trigger: TooltipTriggerProps = {
    'aria-describedby': id,
    onFocus: m.show,
    onBlur: m.hide,
    onMouseEnter: m.show,
    onMouseLeave: m.leave,
    onKeyDown: (event) => applyKey(event, m.key(event.key)),
  };
  return (
    <span
      ref={root}
      class={cx(k('root'), props.class)}
      onPointerOver={(event) => m.pointer(event.pointerType)}
      onPointerOut={(event) => m.pointer(event.pointerType)}
      onPointerDown={(event) => m.press(event.pointerType)}
      onClick={() => m.tap()}
    >
      {props.children(trigger)}
      <span ref={bubble} id={id} role="tooltip" class={k('bubble')} hidden={!open()}>
        {props.content}
      </span>
    </span>
  );
}

export interface InfoTooltipProps {
  /** The explanation. It is the tooltip and the accessible description of the button. */
  text: string;
  /** The accessible name of the button. Default "More information". */
  label?: string;
  /** The side of the button to try first. Default `top`. */
  side?: PlacementSide | undefined;
  class?: string;
}

/** A small "i" button that explains a label in a tooltip. */
export function InfoTooltip(props: InfoTooltipProps): JSX.Element {
  const k = useKitClass('info-tooltip');
  return (
    <Tooltip content={props.text} side={props.side}>
      {(trigger) => (
        <button type="button" {...trigger} {...LATE_FOCUS} class={cx(k('root'), props.class)} aria-label={props.label ?? 'More information'}>
          <Info aria-hidden="true" />
        </button>
      )}
    </Tooltip>
  );
}

export interface OverflowTextProps {
  text: string;
  /** The side of the text to try first. Default `top`. */
  side?: PlacementSide | undefined;
  class?: string;
}

/** One line of text that ends with an ellipsis when cut. The full text shows in a tooltip only when it is cut. */
export function OverflowText(props: OverflowTextProps): JSX.Element {
  const k = useKitClass('overflow-text');
  let span: HTMLSpanElement | undefined;
  const cut = (): boolean => span !== undefined && span.scrollWidth > span.clientWidth;
  return (
    <Tooltip content={props.text} when={cut} side={props.side}>
      {(trigger) => (
        <span ref={span} {...trigger} tabIndex={0} class={cx(k('root'), props.class)}>
          {props.text}
        </span>
      )}
    </Tooltip>
  );
}
