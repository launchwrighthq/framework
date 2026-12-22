/** @jsxImportSource react */
import {
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import Info from 'lucide-react/icons/info';
import X from 'lucide-react/icons/x';
import { anchorPanel } from '../../services/anchor.mts';
import { type CloseGuard, type CloseGuards, createCloseGuards } from '../../services/close-guard.mts';
import { focusInOtherModal, startControl } from '../../services/focus.mts';
import { applyKey } from '../../services/machines/machine.mts';
import { DisclosureMachine, overlayKey, TooltipMachine } from '../../services/machines/overlay.mts';
import { hasOpenOverlay, subscribeOverlays, trackOverlay } from '../../services/overlay-stack.mts';
import { lockScroll } from '../../services/scroll-lock.mts';
import type { ToastStore } from '../../services/toasts.mts';
import { cx, useKitClass } from './context.tsx';
import { Button, Textarea } from './controls.tsx';
import { useKitMachine } from './machine.mts';
import '../../services/kit-css/overlays.css';

/** True while any overlay of either kit is open. It renders again on each open and close. */
export function useHasOpenOverlay(): boolean {
  return useSyncExternalStore(subscribeOverlays, hasOpenOverlay, () => false);
}

interface LayerOptions {
  /** Records the overlay in the overlay stack. */
  modal: boolean;
  exclusive?: boolean;
  /** Stops the page scroller while open. */
  lock?: boolean;
  /** Moves the focus into the panel on open. */
  focus?: boolean;
}

/**
 * The open and close work of an overlay: it records the overlay in the overlay stack, locks the
 * page scroller, moves the focus in and gives it back on close. It returns the Escape and Tab
 * handler of the panel. Escape closes the newest overlay only.
 */
function useLayer(open: boolean, onClose: () => void, panel: RefObject<HTMLElement | null>, opts: LayerOptions) {
  const latest = useRef(onClose);
  latest.current = onClose;
  const dismiss = useCallback(() => latest.current(), []);
  const { exclusive, lock, focus, modal } = opts;

  useEffect(() => {
    if (!open) return undefined;
    const returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const own = panel.current;
    const untrack = trackOverlay(dismiss, { exclusive: exclusive ?? false });
    const release = lock ? lockScroll() : undefined;
    if (focus && own) (startControl(own) ?? own).focus();
    return () => {
      untrack();
      release?.();
      if (focus && !focusInOtherModal(document, own)) returnTo?.focus();
    };
  }, [open, dismiss, exclusive, lock, focus, panel]);

  return (event: KeyboardEvent<HTMLElement>): void => applyKey(event, overlayKey(event, dismiss, panel.current, { modal }));
}

interface OverlayClose {
  guards: CloseGuards;
  close: () => void;
}

const OverlayCloseContext = createContext<OverlayClose | null>(null);

/** The close guards of one overlay, and its close call that runs them before `onClose`. */
function useGuardedClose(onClose: () => void): OverlayClose {
  const latest = useRef(onClose);
  latest.current = onClose;
  const [guards] = useState(createCloseGuards);
  const close = useCallback(() => guards.request(() => latest.current()), [guards]);
  return useMemo(() => ({ guards, close }), [guards, close]);
}

/**
 * Asks `guard` before the nearest `Dialog` or `Sheet` closes by Escape, its close button, the
 * scrim or `useOverlayClose`. Null adds no guard. Outside an overlay it does nothing.
 */
export function useCloseGuard(guard: CloseGuard | null | undefined): void {
  const overlay = useContext(OverlayCloseContext);
  const latest = useRef(guard);
  latest.current = guard;
  const active = guard !== null && guard !== undefined;
  useEffect(() => (overlay !== null && active ? overlay.guards.add(() => latest.current?.() ?? true) : undefined), [overlay, active]);
}

/** The close call of the nearest `Dialog` or `Sheet`, which asks its guards first. Undefined outside one. */
export function useOverlayClose(): (() => void) | undefined {
  return useContext(OverlayCloseContext)?.close;
}

export interface DialogProps {
  open: boolean;
  /** Called on Escape and on a click on the backdrop. The parent sets `open` to false. */
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  className?: string;
  children?: ReactNode;
  /** `alertdialog` for a dialog that interrupts to ask for an answer. Default `dialog`. */
  role?: 'dialog' | 'alertdialog';
}

/**
 * A modal dialog: `role="dialog"`, `aria-modal`, labelled by its title. On open the focus moves to
 * the first control inside, or inside a `data-autofocus="true"` element, Tab stays inside, Escape closes, and on close the focus goes
 * back to the element that had it before. While open it is in the overlay stack and the page does
 * not scroll. Escape and the scrim ask the close guards of the content first (`useCloseGuard`).
 */
export function Dialog({ open, onClose, title, description, className, children, role = 'dialog' }: DialogProps): ReactNode {
  const k = useKitClass('dialog');
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  const guarded = useGuardedClose(onClose);
  const onKeyDown = useLayer(open, guarded.close, panel, { modal: true, lock: true, focus: true });

  if (!open) return null;
  return (
    <div className={k('backdrop')} onClick={(event) => event.target === event.currentTarget && guarded.close()}>
      <div
        ref={panel}
        role={role}
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={description ? `${id}-description` : undefined}
        tabIndex={-1}
        className={cx(k('root'), className)}
        onKeyDown={onKeyDown}
      >
        <h2 id={`${id}-title`} className={k('title')}>
          {title}
        </h2>
        {description ? (
          <p id={`${id}-description`} className={k('description')}>
            {description}
          </p>
        ) : null}
        <div className={k('body')}>
          <OverlayCloseContext.Provider value={guarded}>{children}</OverlayCloseContext.Provider>
        </div>
      </div>
    </div>
  );
}

export type SheetSide = 'bottom' | 'right' | 'left';
/** The width of a left or right sheet: 384, 448, 512, 576, 672 or 768 px. */
export type SheetSize = 'sm' | 'md' | 'lg' | 'xl' | '2xl' | '3xl';

export interface SheetProps extends DialogProps {
  /** The edge the sheet comes from. Default `right`. */
  side?: SheetSide;
  /** The width. A narrower screen gets the full width. The bottom side ignores it. Default 480 px. */
  size?: SheetSize;
  /** Closes every other open overlay before the sheet opens. */
  exclusive?: boolean;
  /** The label of the close button. */
  closeLabel?: string;
}

/**
 * A modal panel on one edge of the screen, with a scrim. It has the keyboard rules of `Dialog`,
 * a close button, the overlay stack record, the scroll lock and the close guards.
 */
export function Sheet({ open, onClose, title, description, side, size, exclusive, closeLabel, className, children }: SheetProps): ReactNode {
  const k = useKitClass('sheet');
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  const guarded = useGuardedClose(onClose);
  const onKeyDown = useLayer(open, guarded.close, panel, { modal: true, lock: true, focus: true, exclusive: exclusive ?? false });

  if (!open) return null;
  return (
    <div className={k('backdrop')} onClick={(event) => event.target === event.currentTarget && guarded.close()}>
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={description ? `${id}-description` : undefined}
        tabIndex={-1}
        data-side={side ?? 'right'}
        className={cx(k('root', side ?? 'right', side !== 'bottom' && size), className)}
        onKeyDown={onKeyDown}
      >
        <div className={k('header')}>
          <h2 id={`${id}-title`} className={k('title')}>
            {title}
          </h2>
          <button type="button" className={k('close')} aria-label={closeLabel ?? 'Close'} onClick={guarded.close}>
            <X aria-hidden="true" />
          </button>
        </div>
        {description ? (
          <p id={`${id}-description`} className={k('description')}>
            {description}
          </p>
        ) : null}
        <div className={k('body')}>
          <OverlayCloseContext.Provider value={guarded}>{children}</OverlayCloseContext.Provider>
        </div>
      </div>
    </div>
  );
}

export interface SheetActionsProps {
  className?: string;
  /** The buttons. A leading `p` or `span` sits at the left end. */
  children?: ReactNode;
}

/**
 * The bottom row of a `Sheet`: it stays in view while the body scrolls. Put it last in the sheet,
 * or last in a form in the sheet. The parent of the row becomes one column, so fields in a grid
 * need an element of their own around them.
 */
export function SheetActions({ className, children }: SheetActionsProps): ReactNode {
  const k = useKitClass('sheet');
  return <div className={cx(k('actions'), className)}>{children}</div>;
}

export interface PopoverProps {
  /** The text of the trigger button. */
  label: ReactNode;
  /** The panel content. A function gets the close call. */
  children: ReactNode | ((close: () => void) => ReactNode);
  /** The name of the panel for assistive technology. Default: the trigger. */
  title?: string;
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
export function Popover({ label, children, title, open, onOpenChange, className, triggerClassName }: PopoverProps): ReactNode {
  const k = useKitClass('popover');
  const id = useId();
  const m = useKitMachine({ open, onOpenChange }, (p) => new DisclosureMachine(p));
  const shown = m.shown();
  const { close } = m;
  const root = useRef<HTMLSpanElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const onKeyDown = useLayer(
    shown,
    () => {
      close();
      trigger.current?.focus();
    },
    panel,
    { modal: false },
  );

  useLayoutEffect(() => (shown && trigger.current && panel.current ? anchorPanel(trigger.current, panel.current) : undefined), [shown]);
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
        tabIndex={-1}
        className={k('panel')}
        hidden={!shown}
      >
        {shown ? (typeof children === 'function' ? children(close) : children) : null}
      </div>
    </span>
  );
}

export interface ReasonDialogProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  /** The label of the reason field. */
  reasonLabel: string;
  confirmLabel: string;
  cancelLabel?: string;
  /** A destructive action: the confirm button is red. */
  danger?: boolean;
  /** Fewest characters after trim. Default 1. */
  minLength?: number;
  maxLength?: number;
  /** Gets the trimmed reason. The dialog shows busy until the promise settles. It handles its own errors, for example with `useWrite`. */
  onConfirm: (reason: string) => void | Promise<void>;
}

/** A dialog that asks for the reason of an audited write. The confirm button waits for a reason. */
export function ReasonDialog(props: ReasonDialogProps): ReactNode {
  const k = useKitClass('reason');
  const fieldId = useId();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const min = props.minLength ?? 1;
  const ready = reason.trim().length >= min && !busy;

  useEffect(() => {
    if (props.open) setReason('');
  }, [props.open]);

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (!ready) return;
    setBusy(true);
    try {
      await props.onConfirm(reason.trim());
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={props.open} onClose={props.onClose} title={props.title} description={props.description}>
      <form className={k('root')} onSubmit={(event) => void submit(event)}>
        <Textarea id={fieldId} label={props.reasonLabel} value={reason} required maxLength={props.maxLength} onChange={(event) => setReason(event.target.value)} />
        <div className={k('actions')}>
          <Button variant="ghost" onClick={props.onClose}>
            {props.cancelLabel ?? 'Cancel'}
          </Button>
          <Button type="submit" variant={props.danger ? 'danger' : 'primary'} disabled={!ready} loading={busy}>
            {props.confirmLabel}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export interface ToasterProps {
  store: ToastStore;
  /** The name of the toast region for assistive technology. */
  label?: string;
  /** The label of each dismiss button. */
  dismissLabel?: string;
  /** Where the region sits while no modal overlay is open. Default `bottom-end`. */
  placement?: ToastPlacement;
}

export type ToastPlacement = 'top' | 'top-end' | 'bottom' | 'bottom-end';

/**
 * The toast region. An `error` or `warning` toast is an `alert`, another one a polite `status`.
 * While a modal overlay is open, the region sits at the top center, clear of the dialog actions.
 */
export function Toaster({ store, label, dismissLabel, placement }: ToasterProps): ReactNode {
  const k = useKitClass('toast');
  const toasts = useSyncExternalStore(store.subscribe, store.list, store.list);
  const clear = useHasOpenOverlay();
  return (
    <section className={k('region', placement && placement !== 'bottom-end' ? placement : null, clear && 'clear')} aria-label={label ?? 'Notifications'}>
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={k('root', toast.tone, toast.persistent && 'persistent')}
          role={toast.tone === 'error' || toast.tone === 'warning' ? 'alert' : 'status'}
          data-key={toast.key ?? undefined}
        >
          <span className={k('message')}>{toast.message}</span>
          <button type="button" className={k('close')} aria-label={dismissLabel ?? 'Dismiss'} onClick={() => store.dismiss(toast.id)}>
            <X aria-hidden="true" />
          </button>
        </div>
      ))}
    </section>
  );
}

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
}

/** A tooltip (`role="tooltip"`) that describes its trigger. It shows on hover and focus; Escape hides it. */
export function Tooltip({ content, children, className, when }: TooltipProps): ReactNode {
  const k = useKitClass('tooltip');
  const id = useId();
  const m = useKitMachine(when, (p) => new TooltipMachine(p));
  const { open } = m.state();
  const trigger: TooltipTriggerProps = {
    'aria-describedby': id,
    onFocus: m.show,
    onBlur: m.hide,
    onMouseEnter: m.show,
    onMouseLeave: m.hide,
    onKeyDown: (event) => applyKey(event, m.key(event.key)),
  };
  return (
    <span className={cx(k('root'), className)}>
      {children(trigger)}
      <span id={id} role="tooltip" className={k('bubble')} hidden={!open}>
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
  className?: string;
}

/** A small "i" button that explains a label in a tooltip. */
export function InfoTooltip({ text, label, className }: InfoTooltipProps): ReactNode {
  const k = useKitClass('info-tooltip');
  return (
    <Tooltip content={text}>
      {(trigger) => (
        <button type="button" {...trigger} data-autofocus="false" className={cx(k('root'), className)} aria-label={label ?? 'More information'}>
          <Info aria-hidden="true" />
        </button>
      )}
    </Tooltip>
  );
}

export interface OverflowTextProps {
  text: string;
  className?: string;
}

/** One line of text that ends with an ellipsis when cut. The full text shows in a tooltip only when it is cut. */
export function OverflowText({ text, className }: OverflowTextProps): ReactNode {
  const k = useKitClass('overflow-text');
  const span = useRef<HTMLSpanElement>(null);
  const cut = (): boolean => {
    const el = span.current;
    return el !== null && el.scrollWidth > el.clientWidth;
  };
  return (
    <Tooltip content={text} when={cut}>
      {(trigger) => (
        <span ref={span} {...trigger} tabIndex={0} className={cx(k('root'), className)}>
          {text}
        </span>
      )}
    </Tooltip>
  );
}
