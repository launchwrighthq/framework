/** @jsxImportSource react */
import { type ReactNode, useEffect, useRef } from 'react';
import Bell from 'lucide-react/icons/bell';
import CircleCheck from 'lucide-react/icons/circle-check';
import CircleX from 'lucide-react/icons/circle-x';
import Info from 'lucide-react/icons/info';
import TriangleExclamationPoint from 'lucide-react/icons/triangle-exclamation-point';
import X from 'lucide-react/icons/x';
import { type ToastItem, ToasterMachine } from '../../services/machines/toaster.mts';
import type { ToastStore } from '../../services/toasts.mts';
import { useKitClass } from './context.tsx';
import { useKitMachine } from './machine.mts';
import { useHasOpenOverlay } from './overlay-layer.tsx';
import { Spinner } from './spinner.tsx';
import '../../services/kit-css/toaster.css';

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

const TOAST_ICONS = { neutral: Bell, info: Info, success: CircleCheck, warning: TriangleExclamationPoint, error: CircleX } as const;

interface ToastCardProps extends ToastItem {
  dismissLabel: string | undefined;
  onAction: () => void;
  onDismiss: () => void;
}

function ToastCard({ toast, leaving, dismissLabel, onAction, onDismiss }: ToastCardProps): ReactNode {
  const k = useKitClass('toast');
  const Icon = TOAST_ICONS[toast.tone];
  return (
    <div
      className={k('root', toast.tone, toast.persistent && 'persistent', leaving && 'leaving')}
      role={toast.tone === 'error' || toast.tone === 'warning' ? 'alert' : 'status'}
      data-key={toast.key ?? undefined}
      data-toast-id={toast.id}
    >
      <span className={k('icon')} aria-hidden="true">
        {toast.busy ? <Spinner size="sm" /> : <Icon />}
      </span>
      <span className={k('text')}>
        <span className={k('message')}>{toast.message}</span>
        {toast.detail ? <span className={k('detail')}>{toast.detail}</span> : null}
      </span>
      {toast.action ? (
        <button type="button" className={k('action')} onClick={onAction}>
          {toast.action.label}
        </button>
      ) : null}
      {toast.busy ? null : (
        <button type="button" className={k('close')} aria-label={dismissLabel ?? 'Dismiss'} onClick={onDismiss}>
          <X aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

/**
 * The toast region. An `error` or `warning` toast is an `alert`, another one a polite `status`.
 * The timers wait while the pointer or the focus is in the region. While a modal overlay is open,
 * the region sits at the top center, clear of the dialog actions, and a press on it does not
 * close the overlay.
 */
export function Toaster({ store, label, dismissLabel, placement }: ToasterProps): ReactNode {
  const k = useKitClass('toast');
  const region = useRef<HTMLElement>(null);
  const m = useKitMachine(store, (current) => new ToasterMachine(current));
  useEffect(() => (region.current ? m.watch(region.current) : undefined), [m, store]);
  const clear = useHasOpenOverlay();
  return (
    <section ref={region} className={k('region', placement && placement !== 'bottom-end' ? placement : null, clear && 'clear')} aria-label={label ?? 'Notifications'}>
      {m.state().items.map((item) => (
        <ToastCard key={item.toast.id} {...item} dismissLabel={dismissLabel} onAction={() => m.act(item.toast.id)} onDismiss={() => m.dismiss(item.toast.id)} />
      ))}
    </section>
  );
}
