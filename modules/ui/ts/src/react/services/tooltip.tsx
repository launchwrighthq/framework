/** @jsxImportSource react */
import { type KeyboardEvent, type ReactNode, useEffect, useId, useLayoutEffect, useRef } from 'react';
import Info from 'lucide-react/icons/info';
import { LATE_FOCUS } from '../../services/focus.mts';
import { applyKey } from '../../services/machines/machine.mts';
import { TooltipMachine } from '../../services/machines/overlay.mts';
import { type PlacementSide, placePanel, TOOLTIP_GAP } from '../../services/placement.mts';
import { cx, useKitClass } from './context.tsx';
import { useKitMachine } from './machine.mts';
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
  children: (trigger: TooltipTriggerProps) => ReactNode;
  className?: string;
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
export function Tooltip({ content, children, className, when, side = 'top', gap = TOOLTIP_GAP }: TooltipProps): ReactNode {
  const k = useKitClass('tooltip');
  const id = useId();
  const m = useKitMachine(when, (p) => new TooltipMachine(p));
  // An empty text draws no bubble: a cell that waits for its hover time gives none yet.
  const open = m.state().open && content !== '';
  const root = useRef<HTMLSpanElement>(null);
  const bubble = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const anchor = root.current?.firstElementChild;
    return open && anchor && bubble.current ? placePanel(anchor, bubble.current, { side, align: 'center', gap }) : undefined;
  }, [open, side, gap]);
  useEffect(() => {
    if (!open) return undefined;
    const outside = (event: Event): void => {
      if (root.current && event.target instanceof Node && !root.current.contains(event.target)) m.hide();
    };
    // The pointer can open a tooltip while the focus is elsewhere, so the trigger alone misses the key.
    const onKeyDown = (event: globalThis.KeyboardEvent): void => void m.key(event.key);
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, m]);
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
      className={cx(k('root'), className)}
      onPointerOver={(event) => m.pointer(event.pointerType)}
      onPointerOut={(event) => m.pointer(event.pointerType)}
      onPointerDown={(event) => m.press(event.pointerType)}
      onClick={() => m.tap()}
    >
      {children(trigger)}
      <span ref={bubble} id={id} role="tooltip" className={k('bubble')} hidden={!open}>
        {content}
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
  className?: string;
}

/** A small "i" button that explains a label in a tooltip. */
export function InfoTooltip({ text, label, side, className }: InfoTooltipProps): ReactNode {
  const k = useKitClass('info-tooltip');
  return (
    <Tooltip content={text} side={side}>
      {(trigger) => (
        <button type="button" {...trigger} {...LATE_FOCUS} className={cx(k('root'), className)} aria-label={label ?? 'More information'}>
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
  className?: string;
}

/** One line of text that ends with an ellipsis when cut. The full text shows in a tooltip only when it is cut. */
export function OverflowText({ text, side, className }: OverflowTextProps): ReactNode {
  const k = useKitClass('overflow-text');
  const span = useRef<HTMLSpanElement>(null);
  const cut = (): boolean => {
    const el = span.current;
    return el !== null && el.scrollWidth > el.clientWidth;
  };
  return (
    <Tooltip content={text} when={cut} side={side}>
      {(trigger) => (
        <span ref={span} {...trigger} tabIndex={0} className={cx(k('root'), className)}>
          {text}
        </span>
      )}
    </Tooltip>
  );
}
