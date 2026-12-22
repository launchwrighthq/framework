/** @jsxImportSource react */
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef } from 'react';
import { DisclosureMachine } from '../../services/machines/overlay.mts';
import { type PlacementAlign, type PlacementSide, placePanel } from '../../services/placement.mts';
import { cx, useKitClass } from './context.tsx';
import { useKitMachine } from './machine.mts';
import { useLayer } from './overlay-layer.tsx';
import '../../services/kit-css/popover.css';

export interface PopoverProps {
  /** The text of the trigger button. */
  label: ReactNode;
  /** The panel content. A function gets the close call. */
  children: ReactNode | ((close: () => void) => ReactNode);
  /** The name of the panel for assistive technology. Default: the trigger. */
  title?: string;
  /** The side of the trigger to try first. The panel flips when the side has no room. Default `bottom`. */
  side?: PlacementSide | undefined;
  /** The edge of the trigger that the panel lines up with. Default `start`. */
  align?: PlacementAlign | undefined;
  /** The state when the parent owns it. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
  triggerClassName?: string;
}

/**
 * A non-modal panel under a trigger button. A click outside or Escape closes it, and Escape gives
 * the focus back to the trigger. While open it is in the overlay stack, and the panel shows in the
 * top layer at the trigger.
 */
export function Popover({ label, children, title, side, align, open, onOpenChange, className, triggerClassName }: PopoverProps): ReactNode {
  const k = useKitClass('popover');
  const id = useId();
  const m = useKitMachine({ open, onOpenChange }, (p) => new DisclosureMachine(p));
  const shown = m.shown();
  const { close } = m;
  const root = useRef<HTMLSpanElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const onKeyDown = useLayer(
    () => {
      close();
      trigger.current?.focus();
    },
    panel,
    { open: shown, modal: false },
  );

  useLayoutEffect(
    () => (shown && trigger.current && panel.current ? placePanel(trigger.current, panel.current, { side, align }) : undefined),
    [shown, side, align],
  );
  useEffect(() => {
    if (!shown) return undefined;
    const outside = (event: Event): void => {
      if (root.current && event.target instanceof Node && !root.current.contains(event.target)) close();
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [shown, close]);

  return (
    <span ref={root} className={cx(k('root'), className)} onKeyDown={onKeyDown}>
      <button
        ref={trigger}
        type="button"
        id={`${id}-trigger`}
        className={cx(k('trigger'), triggerClassName)}
        aria-expanded={shown ? 'true' : 'false'}
        aria-controls={`${id}-panel`}
        aria-haspopup="dialog"
        onClick={() => m.toggle()}
      >
        {label}
      </button>
      <div
        ref={panel}
        id={`${id}-panel`}
        role="dialog"
        aria-label={title}
        aria-labelledby={title === undefined ? `${id}-trigger` : undefined}
        tabIndex={-1}
        className={k('panel')}
        hidden={!shown}
      >
        {shown ? (typeof children === 'function' ? children(close) : children) : null}
      </div>
    </span>
  );
}
