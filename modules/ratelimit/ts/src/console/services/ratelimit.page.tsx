/** @jsxImportSource react */
// The rate limits page of the console: each policy with its algorithm, limit, window and store, and
// the current buckets of the policy that `?policy=` opens, in a sheet.
import { consolePage, CutText, DataGrid, type GridColumn, Icon, Link, refreshAll, StatePill, TimeCell, useConsole, usePoll, useSearchParams } from '@launchwrighthq/console/react';
import { Button, EmptyState, Sheet } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import type { PoliciesView, PolicyRowView } from '../http/policies.mts';

export const meta = consolePage({
  path: '/ratelimit',
  permission: 'ratelimit.read',
  scope: 'platform',
  nav: { group: 'platform', parent: 'operations', label: 'console.nav.ratelimit', icon: 'list-checks', order: 40 },
});

/** A window in its largest whole unit, for example `15 min`. */
function windowText(ms: number): string {
  const units: Array<[number, string]> = [
    [86_400_000, 'd'],
    [3_600_000, 'h'],
    [60_000, 'min'],
    [1_000, 's'],
  ];
  const [size, unit] = units.find(([u]) => ms % u === 0) ?? [1, 'ms'];
  return `${ms / size} ${unit}`;
}

type Bucket = NonNullable<PolicyRowView['buckets']>[number];

const BUCKET_COLUMNS: GridColumn<Bucket>[] = [
  { key: 'subject', label: 'Subject', grow: true, sortable: true },
  { key: 'remaining', label: 'Remaining', kind: 'number', sortable: true },
  { key: 'resetAt', label: 'Full again', sortable: true, render: (b) => <TimeCell at={b.resetAt} /> },
];

/** The columns after the policy name. */
const POLICY_COLUMNS: GridColumn<PolicyRowView>[] = [
  { key: 'algorithm', label: 'Algorithm', sortable: true },
  { key: 'limit', label: 'Limit', sortable: true, render: (p) => `${p.limit} per ${windowText(p.windowMs)}` },
  { key: 'by', label: 'Keyed by', render: (p) => (p.by === 'function' ? 'a function' : p.by.join(', ')) },
  { key: 'store', label: 'Store', sortable: true },
  { key: 'onStoreError', label: 'On store error', sortable: true, render: (p) => <StatePill tone={p.onStoreError === 'deny' ? 'warning' : 'neutral'}>{p.onStoreError}</StatePill> },
];

/** The buckets of the open policy in a sheet. Closing it drops `?policy=` from the URL. */
function Buckets({ policy, onClose }: { policy: PolicyRowView | undefined; onClose: () => void }): ReactNode {
  const { t } = useConsole();
  return (
    <Sheet open={policy !== undefined} onClose={onClose} closeLabel={t('console.form.close')} title={policy === undefined ? '' : `Buckets of ${policy.name}`} description="One bucket per subject. Remaining is what the subject can still take now.">
      {policy === undefined ? null : policy.buckets === null ? (
        <p>The store {policy.store} cannot list its buckets.</p>
      ) : (
        <DataGrid<Bucket>
          id="ratelimit.buckets"
          label={`Buckets of ${policy.name}`}
          plain
          rows={policy.buckets}
          rowKey={(b) => b.subject}
          emptyText="The policy has no bucket now."
          columns={BUCKET_COLUMNS}
        />
      )}
    </Sheet>
  );
}

/** The page of an app with no policy. */
function NoPolicies(): ReactNode {
  return (
    <EmptyState
      className="lw-console-empty"
      title={
        <>
          <Icon name="gauge" size={20} /> The app has no rate limit policy.
        </>
      }
      description="A module or the app declares its policies in code."
      actions={
        <Button variant="secondary" size="sm" onClick={refreshAll}>
          <Icon name="refresh-cw" size={16} />
          Refresh
        </Button>
      }
    />
  );
}

/** Every rate limit policy. `?policy=` opens the buckets of one. */
export default function Ratelimit(): ReactNode {
  const { client } = useConsole();
  const [params, setParams] = useSearchParams();
  const list = usePoll((signal) => client.get<PoliciesView>('/ratelimit/policies', undefined, signal), null);
  const open = params.get('policy');
  const policy = (list.data?.policies ?? []).find((p) => p.name === open);
  const close = (): void => {
    const next = new URLSearchParams(params);
    next.delete('policy');
    setParams(next);
  };
  if (list.data?.policies.length === 0) return <NoPolicies />;
  return (
    <>
      <DataGrid<PolicyRowView>
        id="ratelimit.policies"
        label="Rate limit policies"
        plain
        rows={list.data?.policies}
        error={list.error}
        onRetry={list.refresh}
        rowKey={(p) => p.name}
        columns={[
          {
            key: 'name',
            label: 'Policy',
            grow: true,
            sortable: true,
            render: (p) => (
              <CutText text={p.name}>
                <Link to={`/ratelimit?policy=${encodeURIComponent(p.name)}`} aria-current={open === p.name ? 'true' : undefined}>
                  {p.name}
                </Link>
              </CutText>
            ),
          },
          ...POLICY_COLUMNS,
        ]}
      />
      <Buckets policy={policy} onClose={close} />
    </>
  );
}
