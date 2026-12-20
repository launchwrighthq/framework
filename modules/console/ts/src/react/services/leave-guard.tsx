// The unsaved-changes guard: while a form is dirty, a link, the sidebar and the browser Back
// button ask before they leave the page. Closing the tab gets the browser's own question. A kit
// Dialog or Sheet that holds the form asks the same question before it closes.
import { useCloseGuard } from '@launchwrighthq/ui/react';
import { useCallback, useContext } from 'react';
import { useConfirm } from './confirm.tsx';
import { ConsoleContext } from './context.tsx';
import { useBlocker } from './router.tsx';

/** The question "leave without saving?". Resolves true when the operator leaves. */
function useLeaveQuestion(): () => Promise<boolean> {
  const confirm = useConfirm();
  const t = useContext(ConsoleContext)?.t ?? ((key: string) => key);
  return useCallback(
    () => confirm({ title: t('console.form.leaveTitle'), body: t('console.form.leave'), confirmLabel: t('console.form.leaveConfirm'), danger: true }),
    [confirm, t],
  );
}

/** Asks before the page changes while `dirty` is true. */
export function useUnsavedChanges(dirty: boolean): void {
  useBlocker(dirty, useLeaveQuestion());
}

/**
 * Asks before the enclosing kit `Dialog` or `Sheet` closes (Escape, the close button, the scrim,
 * `useOverlayClose`) while `dirty` is true. Outside an overlay it does nothing.
 */
export function useUnsavedClose(dirty: boolean): void {
  const ask = useLeaveQuestion();
  useCloseGuard(dirty ? ask : null);
}
