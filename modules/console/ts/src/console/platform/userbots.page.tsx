import { Alert, StatusBadge, type StatusTone, useLocale, useTimeZone } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { StatStrip } from '../../react/services/charts.tsx';
import { useConsole } from '../../react/services/context.tsx';
import { DataGrid, type GridColumn } from '../../react/services/data-grid.tsx';
import { refreshAll, usePoll } from '../../react/services/data.mts';
import { CellLines, TimeCell } from '../../react/services/grid-cells.tsx';
import type { Translate } from '../../react/services/i18n.mts';
import { consolePage } from '../../react/services/page.mts';
import { ActionButton, PageHeader } from '../../react/services/page-header.tsx';
import { isMissingEndpoint, PendingModule } from '../../react/services/pending.tsx';
import { hasSession, useAccountActions } from './userbots-actions.mts';
import { LimitsDialog } from './userbots-limits.tsx';
import { SignInDialog } from './userbots-sign-in.tsx';
import { type AccountList, type AccountRow, type Quota, readAccounts } from './userbots-wire.mts';

// The accounts belong to the company, not to a tenant, so the page is not in the tenant console.
export const meta = consolePage({
  path: '/userbots',
  permission: 'userbots.read',
  scope: 'platform',
  description: 'console.userbots.lead',
  nav: { group: 'platform', parent: 'integrations', label: 'console.nav.userbots', icon: 'user-round', order: 40 },
});

const REFRESH_MS = 60_000;
const clock: () => number = Date.now;
/** From this many accounts on, the table has a search box, a filter and pages. */
const LONG_LIST = 25;
/** Holds a count of three digits and its limit, such as `260 / 400`. */
const USAGE_WIDTH = 120;
/** A phone hint or a state. With it, the table fits a page of 1440 px beside the sidebar. */
const SHORT_WIDTH = 128;
const TONES: Readonly<Record<AccountRow['state'], StatusTone>> = { active: 'success', resting: 'warning', signed_out: 'error', banned: 'error', disabled: 'neutral' };

/** What is wrong with the accounts that need attention, each reason once. */
function attentionHint(rows: readonly AccountRow[], t: Translate): string {
  const reasons = rows.flatMap((a) => {
    if (!hasSession(a)) return [t(`console.userbots.state.${a.state}`)];
    return a.appConfigured || a.state === 'disabled' ? [] : [t('console.userbots.fault.app_missing')];
  });
  return reasons.length === 0 ? t('console.userbots.attentionNone') : [...new Set(reasons)].join(', ');
}

/** The day of the pool. The labels stay over skeletons until the first answer. */
function Figures({ list }: { list: AccountList | undefined }): ReactNode {
  const { t } = useConsole();
  const locale = useLocale();
  const count = (n: number | undefined): string => new Intl.NumberFormat(locale).format(n ?? 0);
  const figures = list?.figures;
  const left = (limit: number | undefined): string => t('console.userbots.leftHint', { limit: count(limit) });
  const hint = (text: string): { hint?: string } => (list === undefined ? {} : { hint: text });
  return (
    <StatStrip
      label={t('console.userbots.figures')}
      loading={list === undefined}
      cells={[
        { key: 'ready', label: t('console.userbots.ready'), value: t('console.userbots.readyOf', { ready: count(figures?.ready), total: count(figures?.total) }), hint: t('console.userbots.readyHint') },
        { key: 'lookups', label: t('console.userbots.lookupsLeft'), value: count(figures?.lookups.left), ...hint(left(figures?.lookups.limit)) },
        { key: 'calls', label: t('console.userbots.callsLeft'), value: count(figures?.calls.left), ...hint(left(figures?.calls.limit)) },
        { key: 'attention', label: t('console.userbots.attention'), value: count(figures?.attention), ...hint(attentionHint(list?.rows ?? [], t)) },
      ]}
    />
  );
}

/** The end of a rest, else the last error: words for an error of the module, or the name that Telegram gave. */
function LastError({ account }: { account: AccountRow }): ReactNode {
  const { t } = useConsole();
  const locale = useLocale();
  const timeZone = useTimeZone();
  const { restUntil, lastError } = account;
  if (restUntil !== null) {
    const day = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone });
    const at = new Date(restUntil);
    const today = day.format(at) === day.format(clock());
    const time = new Intl.DateTimeFormat(locale, { ...(today ? {} : { dateStyle: 'medium' as const }), timeStyle: 'short', timeZone }).format(at);
    return <CellLines lines={[t('console.userbots.fault.wait', { time })]} />;
  }
  if (lastError === null) return <span className="lw-console-cell-blank">-</span>;
  const key = `console.userbots.fault.${lastError}`;
  const text = t(key);
  return <CellLines lines={[text === key ? lastError : text]} />;
}

function State({ state, testing }: { state: AccountRow['state']; testing: boolean }): ReactNode {
  const { t } = useConsole();
  return <StatusBadge tone={testing ? 'info' : TONES[state]}>{t(`console.userbots.state.${testing ? 'testing' : state}`)}</StatusBadge>;
}

function columnsOf(t: Translate, testing: (id: string) => boolean): GridColumn<AccountRow>[] {
  const label = (key: string): string => t(`console.userbots.column.${key}`);
  const usage = ({ used, limit }: Quota): string => t('console.userbots.usage', { used, limit });
  return [
    { key: 'label', label: label('account'), grow: true, minWidth: 180, render: (a) => <CellLines lines={[a.label, a.username === null ? t('console.userbots.noUsername') : `@${a.username}`]} /> },
    { key: 'phoneHint', label: label('phone'), minWidth: SHORT_WIDTH },
    { key: 'state', label: label('state'), minWidth: SHORT_WIDTH, render: (a) => <State state={a.state} testing={testing(a.id)} /> },
    { key: 'lookups', label: label('lookups'), kind: 'number', minWidth: USAGE_WIDTH, render: (a) => usage(a.lookups) },
    { key: 'calls', label: label('calls'), kind: 'number', minWidth: USAGE_WIDTH, render: (a) => usage(a.calls) },
    { key: 'lastOkAt', label: label('lastOk'), render: (a) => <TimeCell at={a.lastOkAt} /> },
    { key: 'lastError', label: label('lastError'), minWidth: 170, render: (a) => <LastError account={a} /> },
  ];
}

/** The dialog that is open: a sign-in (of a new account, or of a known one), or the limits of an account. */
type Open = { kind: 'signIn'; account: AccountRow | null } | { kind: 'limits'; account: AccountRow };

/** The Telegram accounts that read public data: the day of the pool, the state of each account and its sign-in. */
export default function Userbots(): ReactNode {
  const { client, can, t, toasts } = useConsole();
  const poll = usePoll((signal) => readAccounts(client, signal), REFRESH_MS);
  const [open, setOpen] = useState<Open | null>(null);
  const close = (): void => setOpen(null);
  const list = poll.data;
  const missing = list?.missingEnv ?? [];
  const canSignIn = list !== undefined && missing.length === 0;
  const { actions, testing } = useAccountActions({
    openLimits: (account) => setOpen({ kind: 'limits', account }),
    openSignIn: (account) => setOpen({ kind: 'signIn', account }),
    canSignIn,
  });
  if (list === undefined && isMissingEndpoint(poll.error)) return <PendingModule module="userbots" path="/v1/console/userbots" />;
  const write = can('userbots.write');
  const add = (): void => setOpen({ kind: 'signIn', account: null });
  const states = ['', ...Object.keys(TONES)].map((value) => ({ value, label: t(`console.userbots.state.${value === '' ? 'all' : value}`) }));
  return (
    <>
      {write ? <PageHeader primary={{ label: t('console.userbots.add'), onClick: add, disabled: !canSignIn }} /> : null}
      {missing.length > 0 ? (
        <Alert tone="warning" title={t('console.userbots.keysTitle')}>
          {t('console.userbots.keysText', { keys: missing.join(', ') })}
        </Alert>
      ) : null}
      {list === undefined && poll.error !== null ? null : <Figures list={list} />}
      <DataGrid<AccountRow>
        id="userbots"
        label={t('console.nav.userbots')}
        rows={list?.rows}
        error={poll.error}
        onRetry={poll.refresh}
        rowKey={(a) => a.id}
        plain={(list?.rows.length ?? 0) < LONG_LIST}
        search={t('console.userbots.search')}
        filters={[{ key: 'state', label: t('console.userbots.column.state'), type: 'select', options: states }]}
        columns={columnsOf(t, testing)}
        emptyText={t('console.userbots.empty')}
        emptyIcon="user-round"
        emptyDescription={t('console.userbots.emptyText')}
        emptyAction={
          write && canSignIn ? (
            <ActionButton icon="plus" variant="secondary" onClick={add}>
              {t('console.userbots.addFirst')}
            </ActionButton>
          ) : undefined
        }
        {...(write ? { rowActions: actions } : {})}
      />
      {open?.kind === 'signIn' ? (
        <SignInDialog
          account={open.account}
          onClose={close}
          onDone={(account) => {
            // The answer of a dialog that is closed leaves the dialog that is open now alone.
            setOpen((now) => (now === open ? null : now));
            toasts.push({ message: t('console.userbots.signIn.done', { label: account.label }) });
            refreshAll();
          }}
        />
      ) : null}
      {open?.kind === 'limits' && list !== undefined ? (
        <LimitsDialog
          account={open.account}
          defaults={list.defaults}
          onClose={close}
          onSaved={() => {
            close();
            refreshAll();
          }}
        />
      ) : null}
    </>
  );
}
