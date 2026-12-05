// The unsaved-changes guard: while a form is dirty, a link, the sidebar and the browser Back
// button ask before they leave the page. Closing the tab gets the browser's own question.
import { useContext } from 'react';
import { useConfirm } from './confirm.tsx';
import { ConsoleContext } from './context.tsx';
import { useBlocker } from './router.tsx';

/** Asks before the page changes while `dirty` is true. */
export function useUnsavedChanges(dirty: boolean): void {
  const confirm = useConfirm();
  const t = useContext(ConsoleContext)?.t ?? ((key: string) => key);
  useBlocker(dirty, () =>
    confirm({ title: t('console.form.leaveTitle'), body: t('console.form.leave'), confirmLabel: t('console.form.leaveConfirm'), danger: true }),
  );
}
