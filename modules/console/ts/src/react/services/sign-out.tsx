// The sign-out button of the sidebar footer. It ends the session through `auth`, then `ConsoleApp`
// opens the sign-in route. A failure keeps the page and shows an error toast.
import { type ReactNode, useState } from 'react';
import { errorText } from './client.mts';
import { useConsole } from './context.tsx';
import { Icon } from './icons.tsx';

export function SignOutButton({ signOut }: { signOut: () => Promise<void> }): ReactNode {
  const { t, toasts } = useConsole();
  const [busy, setBusy] = useState(false);
  const click = (): void => {
    setBusy(true);
    signOut().then(
      () => setBusy(false),
      (err: unknown) => {
        setBusy(false);
        toasts.push({ message: t('console.shell.signOutFailed', { message: errorText(err) }), tone: 'error' });
      },
    );
  };
  return (
    <button type="button" className="lw-console-icon-button" aria-label={t('console.shell.signOut')} title={t('console.shell.signOut')} disabled={busy} onClick={click}>
      <Icon name="log-out" />
    </button>
  );
}
