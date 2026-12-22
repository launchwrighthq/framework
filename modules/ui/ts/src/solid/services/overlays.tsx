/** @jsxImportSource solid-js */
import Info from 'lucide-solid/icons/info';
import X from 'lucide-solid/icons/x';
import { createContext, createEffect, createSignal, createUniqueId, For, on, onCleanup, onMount, Show, useContext, type Accessor, type JSX } from 'solid-js';
import { anchorPanel } from '../../services/anchor.mts';
import { type CloseGuard, type CloseGuards, createCloseGuards } from '../../services/close-guard.mts';
import { focusInOtherModal, startControl } from '../../services/focus.mts';
import { applyKey } from '../../services/machines/machine.mts';
import { DisclosureMachine, overlayKey, TooltipMachine } from '../../services/machines/overlay.mts';
import { hasOpenOverlay, subscribeOverlays, trackOverlay } from '../../services/overlay-stack.mts';
import { lockScroll } from '../../services/scroll-lock.mts';
import type { Toast, ToastStore } from '../../services/toasts.mts';
import { cx, useKitClass } from './context.tsx';
import { Button, Textarea } from './controls.tsx';
import { bindKitMachine } from './machine.mts';
import '../../services/kit-css/overlays.css';

/** True while any overlay of either kit is open. It updates on each open and close. */
export function createHasOpenOverlay(): Accessor<boolean> {
  const [open, setOpen] = createSignal(false);
  onMount(() => {
    setOpen(hasOpenOverlay());
    onCleanup(subscribeOverlays(() => setOpen(hasOpenOverlay())));
  });
  return open;
}

interface LayerOptions {
  /** Keeps Tab inside the panel. */
  modal: boolean;
  exclusive?: () => boolean;
  /** Stops the page scroller while open. */
  lock?: boolean;
  /** Moves the focus into the panel on open and gives it back on close. */
  focus?: boolean;
}

/**
 * The open and close work of an overlay: it records the overlay in the overlay stack, locks the
 * page scroller, moves the focus in and gives it back on close. It returns the Escape and Tab
 * handler of the panel. Escape closes the newest overlay only.
 */
function createLayer(open: Accessor<boolean>, onClose: () => void, panel: () => HTMLElement | undefined, opts: LayerOptions) {
  const dismiss = (): void => onClose();
  let returnTo: HTMLElement | null = null;
  let own: HTMLElement | null = null;
  let untrack: (() => void) | undefined;
  let release: (() => void) | undefined;
  const stop = (): void => {
    if (!untrack) return;
    untrack();
    untrack = undefined;
    release?.();
    release = undefined;
    if (opts.focus && !focusInOtherModal(document, own)) returnTo?.focus();
    returnTo = null;
    own = null;
  };
  createEffect(
    on(open, (isOpen) => {
      if (!isOpen) {
        stop();
        return;
      }
      if (untrack) return;
      returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      own = panel() ?? null;
      untrack = trackOverlay(dismiss, { exclusive: opts.exclusive?.() ?? false });
      if (opts.lock) release = lockScroll();
      if (opts.focus && own) (startControl(own) ?? own).focus();
    }),
  );
  onCleanup(stop);

  return (event: KeyboardEvent): void => applyKey(event, overlayKey(event, dismiss, panel(), { modal: opts.modal }));
}

interface OverlayClose {
  guards: CloseGuards;
  close: () => void;
}

const OverlayCloseContext = createContext<OverlayClose | null>(null);

/** The close guards of one overlay, and its close call that runs them before `onClose`. */
function createGuardedClose(onClose: () => void): OverlayClose {
  const guards = createCloseGuards();
  return { guards, close: () => guards.request(onClose) };
}

/**
 * Asks `guard` before the nearest `Dialog` or `Sheet` closes by Escape, its close button, the
 * scrim or `useOverlayClose`, for the life of the owner. Outside an overlay it does nothing.
 */
export function useCloseGuard(guard: CloseGuard): void {
  const overlay = useContext(OverlayCloseContext);
  if (overlay !== null) onCleanup(overlay.guards.add(guard));
}

/** The close call of the nearest `Dialog` or `Sheet`, which asks its guards first. Undefined outside one. */
export function useOverlayClose(): (() => void) | undefined {
  return useContext(OverlayCloseContext)?.close;
}

export interface DialogProps {
  open: boolean;
  /** Called on Escape and on a click on the backdrop. The parent sets `open` to false. */
  onClose: () => void;
  title: JSX.Element;
  description?: JSX.Element;
  class?: string;
  children?: JSX.Element;
  /** `alertdialog` for a dialog that interrupts to ask for an answer. Default `dialog`. */
  role?: 'dialog' | 'alertdialog';
}

/**
 * A modal dialog: `role="dialog"`, `aria-modal`, labelled by its title. On open the focus moves to
 * the first control inside, or inside a `data-autofocus="true"` element, Tab stays inside, Escape closes, and on close the focus goes
 * back to the element that had it before. While open it is in the overlay stack and the page does
 * not scroll. Escape and the scrim ask the close guards of the content first (`useCloseGuard`).
 */
export function Dialog(props: DialogProps): JSX.Element {
  const k = useKitClass('dialog');
  const id = createUniqueId();
  let panel: HTMLDivElement | undefined;
  const guarded = createGuardedClose(() => props.onClose());
  const onKeyDown = createLayer(() => props.open, guarded.close, () => panel, { modal: true, lock: true, focus: true });

  return (
    <Show when={props.open}>
      <div class={k('backdrop')} onClick={(event) => event.target === event.currentTarget && guarded.close()}>
        <div
          ref={panel}
          role={props.role ?? 'dialog'}
          aria-modal="true"
          aria-labelledby={`${id}-title`}
          aria-describedby={props.description ? `${id}-description` : undefined}
          tabIndex={-1}
          class={cx(k('root'), props.class)}
          onKeyDown={onKeyDown}
        >
          <h2 id={`${id}-title`} class={k('title')}>
            {props.title}
          </h2>
          <Show when={props.description}>
            <p id={`${id}-description`} class={k('description')}>
              {props.description}
            </p>
          </Show>
          <div class={k('body')}>
            <OverlayCloseContext.Provider value={guarded}>{props.children}</OverlayCloseContext.Provider>
          </div>
        </div>
      </div>
    </Show>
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
export function Sheet(props: SheetProps): JSX.Element {
  const k = useKitClass('sheet');
  const id = createUniqueId();
  let panel: HTMLDivElement | undefined;
  const guarded = createGuardedClose(() => props.onClose());
  const onKeyDown = createLayer(() => props.open, guarded.close, () => panel, {
    modal: true,
    lock: true,
    focus: true,
    exclusive: () => props.exclusive ?? false,
  });
  const side = () => props.side ?? 'right';

  return (
    <Show when={props.open}>
      <div class={k('backdrop')} onClick={(event) => event.target === event.currentTarget && guarded.close()}>
        <div
          ref={panel}
          role="dialog"
          aria-modal="true"
          aria-labelledby={`${id}-title`}
          aria-describedby={props.description ? `${id}-description` : undefined}
          tabIndex={-1}
          data-side={side()}
          class={cx(k('root', side(), side() !== 'bottom' && props.size), props.class)}
          onKeyDown={onKeyDown}
        >
          <div class={k('header')}>
            <h2 id={`${id}-title`} class={k('title')}>
              {props.title}
            </h2>
            <button type="button" class={k('close')} aria-label={props.closeLabel ?? 'Close'} onClick={() => guarded.close()}>
              <X aria-hidden="true" />
            </button>
          </div>
          <Show when={props.description}>
            <p id={`${id}-description`} class={k('description')}>
              {props.description}
            </p>
          </Show>
          <div class={k('body')}>
            <OverlayCloseContext.Provider value={guarded}>{props.children}</OverlayCloseContext.Provider>
          </div>
        </div>
      </div>
    </Show>
  );
}

export interface SheetActionsProps {
  class?: string;
  /** The buttons. A leading `p` or `span` sits at the left end. */
  children?: JSX.Element;
}

/**
 * The bottom row of a `Sheet`: it stays in view while the body scrolls. Put it last in the sheet,
 * or last in a form in the sheet. The parent of the row becomes one column, so fields in a grid
 * need an element of their own around them.
 */
export function SheetActions(props: SheetActionsProps): JSX.Element {
  const k = useKitClass('sheet');
  return <div class={cx(k('actions'), props.class)}>{props.children}</div>;
}

export interface PopoverProps {
  /** The text of the trigger button. */
  label: JSX.Element;
  /** The panel content. A function gets the close call. */
  children: JSX.Element | ((close: () => void) => JSX.Element);
  /** The name of the panel for assistive technology. */
  title?: string;
  /** The state when the parent owns it. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  class?: string;
  triggerClass?: string;
}

/**
 * A non-modal panel under a trigger button. A click outside or Escape closes it, and Escape gives
 * the focus back to the trigger. While open it is in the overlay stack, and the panel shows in the
 * top layer at the trigger.
 */
export function Popover(props: PopoverProps): JSX.Element {
  const k = useKitClass('popover');
  const id = createUniqueId();
  const m = new DisclosureMachine(() => props);
  const state = bindKitMachine(m);
  const shown = () => {
    state();
    return m.shown();
  };
  const { close } = m;
  let root: HTMLSpanElement | undefined;
  let panel: HTMLDivElement | undefined;
  let trigger: HTMLButtonElement | undefined;
  // Made before createLayer, so the panel is in the top layer before the layer effect runs.
  createEffect(() => {
    if (shown() && trigger && panel) onCleanup(anchorPanel(trigger, panel));
  });
  const onKeyDown = createLayer(
    shown,
    () => {
      close();
      trigger?.focus();
    },
    () => panel,
    { modal: false },
  );

  createEffect(() => {
    if (!shown()) return;
    const outside = (event: Event): void => {
      if (root && event.target instanceof Node && !root.contains(event.target)) close();
    };
    document.addEventListener('pointerdown', outside);
    onCleanup(() => document.removeEventListener('pointerdown', outside));
  });

  const content = (): JSX.Element => {
    const children = props.children;
    return typeof children === 'function' ? (children as (close: () => void) => JSX.Element)(close) : children;
  };

  return (
    <span ref={root} class={cx(k('root'), props.class)} onKeyDown={onKeyDown}>
      <button
        ref={trigger}
        type="button"
        class={cx(k('trigger'), props.triggerClass)}
        aria-expanded={shown() ? 'true' : 'false'}
        aria-controls={`${id}-panel`}
        aria-haspopup="dialog"
        onClick={() => m.toggle()}
      >
        {props.label}
      </button>
      <div ref={panel} id={`${id}-panel`} role="dialog" aria-label={props.title} tabIndex={-1} class={k('panel')} hidden={!shown()}>
        <Show when={shown()}>{content()}</Show>
      </div>
    </span>
  );
}

export interface ReasonDialogProps {
  open: boolean;
  onClose: () => void;
  title: JSX.Element;
  description?: JSX.Element;
  /** The label of the reason field. */
  reasonLabel: string;
  confirmLabel: string;
  cancelLabel?: string;
  /** A destructive action: the confirm button is red. */
  danger?: boolean;
  /** Fewest characters after trim. Default 1. */
  minLength?: number;
  maxLength?: number;
  /** Gets the trimmed reason. The dialog shows busy until the promise settles. It handles its own errors. */
  onConfirm: (reason: string) => void | Promise<void>;
}

/** A dialog that asks for the reason of an audited write. The confirm button waits for a reason. */
export function ReasonDialog(props: ReasonDialogProps): JSX.Element {
  const k = useKitClass('reason');
  const fieldId = createUniqueId();
  const [reason, setReason] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  const ready = () => reason().trim().length >= (props.minLength ?? 1) && !busy();

  createEffect(
    on(
      () => props.open,
      (open) => {
        if (open) setReason('');
      },
    ),
  );

  const submit = async (event: SubmitEvent): Promise<void> => {
    event.preventDefault();
    if (!ready()) return;
    setBusy(true);
    try {
      await props.onConfirm(reason().trim());
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={props.open} onClose={props.onClose} title={props.title} description={props.description}>
      <form class={k('root')} onSubmit={(event) => void submit(event)}>
        <Textarea id={fieldId} label={props.reasonLabel} value={reason()} required maxLength={props.maxLength} onInput={(event) => setReason(event.currentTarget.value)} />
        <div class={k('actions')}>
          <Button variant="ghost" onClick={() => props.onClose()}>
            {props.cancelLabel ?? 'Cancel'}
          </Button>
          <Button type="submit" variant={props.danger ? 'danger' : 'primary'} disabled={!ready()} loading={busy()}>
            {props.confirmLabel}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export type ToastPlacement = 'top' | 'top-end' | 'bottom' | 'bottom-end';

export interface ToasterProps {
  store: ToastStore;
  /** The name of the toast region for assistive technology. */
  label?: string;
  /** The label of each dismiss button. */
  dismissLabel?: string;
  /** Where the region sits while no modal overlay is open. Default `bottom-end`. */
  placement?: ToastPlacement;
}

/**
 * The toast region. An `error` or `warning` toast is an `alert`, another one a polite `status`.
 * While a modal overlay is open, the region sits at the top center, clear of the dialog actions.
 */
export function Toaster(props: ToasterProps): JSX.Element {
  const k = useKitClass('toast');
  const [toasts, setToasts] = createSignal<readonly Toast[]>(props.store.list());
  onMount(() => {
    setToasts(props.store.list());
    onCleanup(props.store.subscribe(() => setToasts(props.store.list())));
  });
  const placement = () => (props.placement && props.placement !== 'bottom-end' ? props.placement : null);
  const clear = createHasOpenOverlay();
  return (
    <section class={k('region', placement(), clear() && 'clear')} aria-label={props.label ?? 'Notifications'}>
      <For each={toasts()}>
        {(toast) => (
          <div class={k('root', toast.tone, toast.persistent && 'persistent')} role={toast.tone === 'error' || toast.tone === 'warning' ? 'alert' : 'status'} data-key={toast.key ?? undefined}>
            <span class={k('message')}>{toast.message}</span>
            <button type="button" class={k('close')} aria-label={props.dismissLabel ?? 'Dismiss'} onClick={() => props.store.dismiss(toast.id)}>
              <X aria-hidden="true" />
            </button>
          </div>
        )}
      </For>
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
  children: (trigger: TooltipTriggerProps) => JSX.Element;
  class?: string;
  /** Shows the tooltip only when this returns true at the moment it would open. */
  when?: () => boolean;
}

/** A tooltip (`role="tooltip"`) that describes its trigger. It shows on hover and focus; Escape hides it. */
export function Tooltip(props: TooltipProps): JSX.Element {
  const k = useKitClass('tooltip');
  const id = createUniqueId();
  const m = new TooltipMachine(() => props.when);
  const state = bindKitMachine(m);
  const open = () => state().open;
  const trigger: TooltipTriggerProps = {
    'aria-describedby': id,
    onFocus: m.show,
    onBlur: m.hide,
    onMouseEnter: m.show,
    onMouseLeave: m.hide,
    onKeyDown: (event) => applyKey(event, m.key(event.key)),
  };
  return (
    <span class={cx(k('root'), props.class)}>
      {props.children(trigger)}
      <span id={id} role="tooltip" class={k('bubble')} hidden={!open()}>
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
  class?: string;
}

/** A small "i" button that explains a label in a tooltip. */
export function InfoTooltip(props: InfoTooltipProps): JSX.Element {
  const k = useKitClass('info-tooltip');
  return (
    <Tooltip content={props.text}>
      {(trigger) => (
        <button type="button" {...trigger} data-autofocus="false" class={cx(k('root'), props.class)} aria-label={props.label ?? 'More information'}>
          <Info aria-hidden="true" />
        </button>
      )}
    </Tooltip>
  );
}

export interface OverflowTextProps {
  text: string;
  class?: string;
}

/** One line of text that ends with an ellipsis when cut. The full text shows in a tooltip only when it is cut. */
export function OverflowText(props: OverflowTextProps): JSX.Element {
  const k = useKitClass('overflow-text');
  let span: HTMLSpanElement | undefined;
  const cut = (): boolean => span !== undefined && span.scrollWidth > span.clientWidth;
  return (
    <Tooltip content={props.text} when={cut}>
      {(trigger) => (
        <span ref={span} {...trigger} tabIndex={0} class={cx(k('root'), props.class)}>
          {props.text}
        </span>
      )}
    </Tooltip>
  );
}
