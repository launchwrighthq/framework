// The row menu of a Telegram account: test, limits, sign in again, disable or enable, and remove.
import { useLocale } from '@launchwrighthq/ui/react';
import { useConfirm } from '../../react/services/confirm.tsx';
import { useConsole } from '../../react/services/context.tsx';
import { refreshAll, useWrite } from '../../react/services/data.mts';
import type { RowAction } from '../../react/services/grid-row-actions.tsx';
import { ConsoleKitError } from '../../react/services/kit-error.mts';
import { type AccountRow, codeOf, refusalText } from './userbots-wire.mts';

/** False for an account that Telegram or its ban ended: only a new sign-in brings it back. */
export const hasSession = (a: AccountRow): boolean => a.state !== 'signed_out' && a.state !== 'banned';

interface TestAnswer {
  me: { username: string | null; firstName: string | null };
}

export interface AccountActionsOptions {
  openLimits: (account: AccountRow) => void;
  openSignIn: (account: AccountRow) => void;
  /** False when no Telegram app is set up. */
  canSignIn: boolean;
}

export interface AccountActions {
  actions: (account: AccountRow) => RowAction[];
  /** True while the test of the account runs. It can wait 30 s for the gap of the account. */
  testing: (id: string) => boolean;
}

export function useAccountActions({ openLimits, openSignIn, canSignIn }: AccountActionsOptions): AccountActions {
  const { client, t, toasts } = useConsole();
  const locale = useLocale();
  const confirm = useConfirm();

  /** `call` with its refusal in the words of the page. The toast of the kit shows the message. */
  const worded =
    <A extends unknown[], T>(call: (...args: A) => Promise<T>) =>
    async (...args: A): Promise<T> => {
      try {
        return await call(...args);
      } catch (err) {
        throw new ConsoleKitError('console.userbots.refused', refusalText(err, t, locale), { code: codeOf(err) });
      }
    };
  const test = useWrite(
    worded((a: AccountRow) => client.post<TestAnswer>(`/userbots/${a.id}/test`)),
    {
      key: (a) => a.id,
      done: ({ me }, a) => t('console.userbots.tested', { label: a.label, name: me.username === null ? (me.firstName ?? a.phoneHint) : `@${me.username}` }),
      onDone: refreshAll,
    },
  );
  const move = useWrite(
    worded((a: AccountRow, to: 'enable' | 'disable') => client.post(`/userbots/${a.id}/${to}`)),
    { onDone: refreshAll },
  );

  /** Signs out and deletes. When Telegram does not confirm, it asks before it deletes the row alone. */
  const remove = async (a: AccountRow): Promise<void> => {
    let said = 'removed';
    try {
      await client.request('DELETE', `/userbots/${a.id}`);
    } catch (err) {
      if (codeOf(err) !== 'userbots.sign_out.unconfirmed') throw err;
      const alone = await confirm({
        title: t('console.userbots.forceTitle'),
        body: t('console.userbots.forceText', { label: a.label }),
        confirmLabel: t('console.userbots.forceConfirm'),
        danger: true,
      });
      if (!alone) return;
      await client.request('DELETE', `/userbots/${a.id}`, { query: { force: true } });
      said = 'forced';
    }
    toasts.push({ message: t(`console.userbots.${said}`, { label: a.label }) });
    refreshAll();
  };

  const item = (id: string, run: () => unknown, more: Partial<RowAction> = {}): RowAction => ({
    id,
    label: t(`console.userbots.action.${id}`),
    run: async () => {
      await run();
    },
    ...more,
  });
  const actions = (a: AccountRow): RowAction[] => [
    ...(hasSession(a) ? [item('test', () => test.run(a), { disabled: a.state === 'resting' || !a.appConfigured || test.isBusy(a.id) })] : []),
    item('limits', () => openLimits(a)),
    item('signIn', () => openSignIn(a), { disabled: !canSignIn }),
    ...(a.state === 'disabled' ? [item('enable', () => move.run(a, 'enable'))] : []),
    ...(hasSession(a) && a.state !== 'disabled' ? [item('disable', () => move.run(a, 'disable'))] : []),
    item('remove', () => worded(remove)(a), {
      danger: true,
      confirm: {
        title: t('console.userbots.removeTitle', { label: a.label }),
        body: t('console.userbots.removeText'),
        confirmLabel: t('console.userbots.action.remove'),
        danger: true,
      },
    }),
  ];
  return { actions, testing: test.isBusy };
}
