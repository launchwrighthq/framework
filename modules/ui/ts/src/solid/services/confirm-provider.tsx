/** @jsxImportSource solid-js */
// A confirm dialog as a promise: `if (await confirm({ title, body })) ...`.
import { createContext, createSignal, type JSX, onCleanup, useContext } from 'solid-js';
import { ConfirmDialog, type ConfirmRow } from './confirm.tsx';
import { useKitText } from './context.tsx';
import type { DialogSize } from './dialog.tsx';

export interface ConfirmRequest {
  title: string;
  /** What the action does. A text describes the dialog and stands under the title. Other content stands in the body. */
  body?: JSX.Element;
  /** The rows the action touches: a name, and what stands beside it. */
  list?: readonly ConfirmRow[] | undefined;
  /** The width of the dialog. Default `md`. */
  size?: DialogSize | undefined;
  confirmLabel?: string | undefined;
  cancelLabel?: string | undefined;
  /** A destructive action gets the danger button. */
  danger?: boolean | undefined;
  /** The confirm button stays off until the operator types this exact text. */
  phrase?: string | undefined;
  /** The label of the phrase field. Default `Type <phrase> to confirm`. */
  phraseLabel?: string | undefined;
}

/** Asks one question and answers true on Confirm. */
export type Confirm = (request: ConfirmRequest) => Promise<boolean>;

export interface ConfirmProviderProps {
  children: JSX.Element;
  /** The confirm label of a request without one. Default `confirm` of the kit text: `Confirm`. */
  okLabel?: string | undefined;
  /** The cancel label of a request without one. Default `cancel` of the kit text. */
  cancelLabel?: string | undefined;
}

const ConfirmContext = createContext<Confirm | null>(null);

/** Holds one confirm dialog for the tree. A second request while one is open answers false, and so does an open one when the provider unmounts. */
export function ConfirmProvider(props: ConfirmProviderProps): JSX.Element {
  const text = useKitText();
  const [request, setRequest] = createSignal<ConfirmRequest | null>(null);
  let resolver: ((ok: boolean) => void) | null = null;
  const finish = (ok: boolean): void => {
    resolver?.(ok);
    resolver = null;
    setRequest(null);
  };
  const confirm: Confirm = (next) => {
    if (resolver !== null) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      resolver = resolve;
      setRequest(next);
    });
  };
  onCleanup(() => {
    resolver?.(false);
    resolver = null;
  });
  const line = (): string | undefined => {
    const body = request()?.body;
    return typeof body === 'string' ? body : undefined;
  };
  return (
    <ConfirmContext.Provider value={confirm}>
      {props.children}
      <ConfirmDialog
        open={request() !== null}
        onClose={() => finish(false)}
        onConfirm={() => finish(true)}
        title={request()?.title ?? ''}
        description={line()}
        confirmLabel={request()?.confirmLabel ?? props.okLabel ?? text.confirm}
        cancelLabel={request()?.cancelLabel ?? props.cancelLabel}
        danger={request()?.danger}
        phrase={request()?.phrase}
        phraseLabel={request()?.phraseLabel}
        list={request()?.list}
        size={request()?.size}
      >
        {line() === undefined ? request()?.body : undefined}
      </ConfirmDialog>
    </ConfirmContext.Provider>
  );
}

/** The confirm call of the nearest `ConfirmProvider`. */
export function useConfirm(): Confirm {
  const confirm = useContext(ConfirmContext);
  if (confirm === null) throw new Error('useConfirm runs outside <ConfirmProvider>.');
  return confirm;
}
