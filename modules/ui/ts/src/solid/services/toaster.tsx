/** @jsxImportSource solid-js */
import Bell from 'lucide-solid/icons/bell';
import CircleCheck from 'lucide-solid/icons/circle-check';
import CircleX from 'lucide-solid/icons/circle-x';
import Info from 'lucide-solid/icons/info';
import TriangleExclamationPoint from 'lucide-solid/icons/triangle-exclamation-point';
import X from 'lucide-solid/icons/x';
import { createEffect, createMemo, For, type JSX, onCleanup, Show } from 'solid-js';
import { Dynamic } from 'solid-js/web';
import { type ToastItem, ToasterMachine } from '../../services/machines/toaster.mts';
import type { ToastStore } from '../../services/toasts.mts';
import { useKitClass } from './context.tsx';
import { bindKitMachine } from './machine.mts';
import { createHasOpenOverlay } from './overlay-layer.tsx';
import { Spinner } from './spinner.tsx';
import '../../services/kit-css/toaster.css';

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

const TOAST_ICONS = { neutral: Bell, info: Info, success: CircleCheck, warning: TriangleExclamationPoint, error: CircleX } as const;

interface ToastCardProps {
  item: ToastItem;
  dismissLabel: string | undefined;
  onAction: () => void;
  onDismiss: () => void;
}

function ToastCard(props: ToastCardProps): JSX.Element {
  const k = useKitClass('toast');
  const toast = () => props.item.toast;
  return (
    <div
      class={k('root', toast().tone, toast().persistent && 'persistent', props.item.leaving && 'leaving')}
      role={toast().tone === 'error' || toast().tone === 'warning' ? 'alert' : 'status'}
      data-key={toast().key ?? undefined}
      data-toast-id={toast().id}
    >
      <span class={k('icon')} aria-hidden="true">
        <Show when={toast().busy} fallback={<Dynamic component={TOAST_ICONS[toast().tone]} />}>
          <Spinner size="sm" />
        </Show>
      </span>
      <span class={k('text')}>
        <span class={k('message')}>{toast().message}</span>
        <Show when={toast().detail}>
          <span class={k('detail')}>{toast().detail}</span>
        </Show>
      </span>
      <Show when={toast().action}>
        {(action) => (
          <button type="button" class={k('action')} onClick={() => props.onAction()}>
            {action().label}
          </button>
        )}
      </Show>
      <Show when={!toast().busy}>
        <button type="button" class={k('close')} aria-label={props.dismissLabel ?? 'Dismiss'} onClick={() => props.onDismiss()}>
          <X aria-hidden="true" />
        </button>
      </Show>
    </div>
  );
}

/**
 * The toast region. An `error` or `warning` toast is an `alert`, another one a polite `status`.
 * The timers wait while the pointer or the focus is in the region. While a modal overlay is open,
 * the region sits at the top center, clear of the dialog actions, and a press on it does not
 * close the overlay.
 */
export function Toaster(props: ToasterProps): JSX.Element {
  const k = useKitClass('toast');
  let region!: HTMLElement;
  const m = new ToasterMachine(() => props.store);
  const state = bindKitMachine(m);
  createEffect(() => {
    void props.store;
    onCleanup(m.watch(region));
  });
  const placement = () => (props.placement && props.placement !== 'bottom-end' ? props.placement : null);
  const clear = createHasOpenOverlay();
  // A row per id: a toast that changes in place keeps its element, so its enter motion runs once.
  const ids = createMemo(() => state().items.map((item) => item.toast.id));
  return (
    <section ref={region} class={k('region', placement(), clear() && 'clear')} aria-label={props.label ?? 'Notifications'}>
      <For each={ids()}>
        {(id) => {
          const found = () => state().items.find((item) => item.toast.id === id);
          // The last item stays for the moment between its drop and the removal of its row.
          const item = createMemo<ToastItem>((last) => found() ?? last, found() as ToastItem);
          return <ToastCard item={item()} dismissLabel={props.dismissLabel} onAction={() => m.act(id)} onDismiss={() => m.dismiss(id)} />;
        }}
      </For>
    </section>
  );
}
