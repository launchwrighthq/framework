// A confirm dialog as a promise: `if (await confirm({ title, body })) ...`, on the kit ConfirmDialog.
import { ConfirmDialog } from '@launchwrighthq/ui/react';
import { createContext, type ReactNode, useCallback, useContext, useMemo, useRef, useState } from 'react';

export interface ConfirmRequest {
  title: string;
  body?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** A destructive action gets the danger button. */
  danger?: boolean;
  /** The confirm button stays off until the operator types this exact text. */
  phrase?: string;
  /** The label of the phrase field. Default `Type <phrase> to confirm`. */
  phraseLabel?: string;
}

export type Confirm = (request: ConfirmRequest) => Promise<boolean>;

const ConfirmContext = createContext<Confirm | null>(null);

/** Holds one confirm dialog for the tree. A second request while one is open answers false. */
export function ConfirmProvider({ children, okLabel = 'Confirm', cancelLabel = 'Cancel' }: { children: ReactNode; okLabel?: string; cancelLabel?: string }): ReactNode {
  const [open, setOpen] = useState<ConfirmRequest | null>(null);
  const resolver = useRef<((ok: boolean) => void) | null>(null);
  const finish = useCallback((ok: boolean) => {
    resolver.current?.(ok);
    resolver.current = null;
    setOpen(null);
  }, []);
  const confirm = useCallback<Confirm>((request) => {
    if (resolver.current !== null) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve;
      setOpen(request);
    });
  }, []);
  const value = useMemo(() => confirm, [confirm]);
  return (
    <ConfirmContext.Provider value={value}>
      {children}
      <ConfirmDialog
        open={open !== null}
        onClose={() => finish(false)}
        onConfirm={() => finish(true)}
        title={open?.title ?? ''}
        confirmLabel={open?.confirmLabel ?? okLabel}
        cancelLabel={open?.cancelLabel ?? cancelLabel}
        danger={open?.danger ?? false}
        phrase={open?.phrase ?? ''}
        phraseLabel={open?.phraseLabel}
      >
        {open?.body ? <div className="lw-console-confirm-body">{open.body}</div> : null}
      </ConfirmDialog>
    </ConfirmContext.Provider>
  );
}

export function useConfirm(): Confirm {
  const value = useContext(ConfirmContext);
  if (value === null) throw new Error('useConfirm runs outside <ConfirmProvider>.');
  return value;
}
