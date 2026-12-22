/** @jsxImportSource react */
// A confirm dialog as a promise: `if (await confirm({ title, body })) ...`.
import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { ConfirmDialog, type ConfirmRow } from './confirm.tsx';
import { useKitText } from './context.tsx';
import type { DialogSize } from './dialog.tsx';

export interface ConfirmRequest {
  title: string;
  /** What the action does. A text describes the dialog and stands under the title. Other content stands in the body. */
  body?: ReactNode;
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
  children: ReactNode;
  /** The confirm label of a request without one. Default `confirm` of the kit text: `Confirm`. */
  okLabel?: string | undefined;
  /** The cancel label of a request without one. Default `cancel` of the kit text. */
  cancelLabel?: string | undefined;
}

const ConfirmContext = createContext<Confirm | null>(null);

/** Holds one confirm dialog for the tree. A second request while one is open answers false, and so does an open one when the provider unmounts. */
export function ConfirmProvider({ children, okLabel, cancelLabel }: ConfirmProviderProps): ReactNode {
  const text = useKitText();
  const [request, setRequest] = useState<ConfirmRequest | null>(null);
  const resolver = useRef<((ok: boolean) => void) | null>(null);
  const finish = (ok: boolean): void => {
    resolver.current?.(ok);
    resolver.current = null;
    setRequest(null);
  };
  const confirm = useCallback<Confirm>((next) => {
    if (resolver.current !== null) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve;
      setRequest(next);
    });
  }, []);
  useEffect(
    () => () => {
      resolver.current?.(false);
      resolver.current = null;
    },
    [],
  );
  const body = request?.body;
  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <ConfirmDialog
        open={request !== null}
        onClose={() => finish(false)}
        onConfirm={() => finish(true)}
        title={request?.title ?? ''}
        description={typeof body === 'string' ? body : undefined}
        confirmLabel={request?.confirmLabel ?? okLabel ?? text.confirm}
        cancelLabel={request?.cancelLabel ?? cancelLabel}
        danger={request?.danger}
        phrase={request?.phrase}
        phraseLabel={request?.phraseLabel}
        list={request?.list}
        size={request?.size}
      >
        {typeof body === 'string' ? null : body}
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
