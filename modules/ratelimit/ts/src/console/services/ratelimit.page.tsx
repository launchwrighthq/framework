/** @jsxImportSource react */
// The rate limits page of the console: each policy with its algorithm, limit, window and store, and
// the current buckets of the policy that `?policy=` opens.
import { consolePage, CutText, DataGrid, type GridColumn, Link, useConsole, usePoll, useSearchParams } from '@launchwrighthq/console/react';
import { Badge, Card } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import type { PoliciesView, PolicyRowView } from '../http/policies.mts';

export const meta = consolePage({
  path: '/ratelimit',
  permission: 'ratelimit.read',
  scope: 'platform',
  nav: { group: 'operations', label: 'Rate limits', icon: 'activity', order: 40 },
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
  { key: 'subject', label: 'Subject', grow: true },
  { key: 'remaining', label: 'Remaining', kind: 'number' },
  { key: 'resetAt', label: 'Full again at' },
];

/** The columns after the policy name. */
const POLICY_COLUMNS: GridColumn<PolicyRowView>[] = [
  { key: 'algorithm', label: 'Algorithm' },
  { key: 'limit', label: 'Limit', render: (p) => `${p.limit} per ${windowText(p.windowMs)}` },
  { key: 'by', label: 'Keyed by', render: (p) => (p.by === 'function' ? 'a function' : p.by.join(', ')) },
  { key: 'store', label: 'Store' },
  { key: 'onStoreError', label: 'On store error', kind: 'status', render: (p) => <Badge tone={p.onStoreError === 'deny' ? 'primary' : 'tertiary'}>{p.onStoreError}</Badge> },
];

function Buckets({ policy }: { policy: PolicyRowView }): ReactNode {
  return (
    <Card title={`Buckets of ${policy.name}`} description="The current buckets, one per subject. Remaining is what the subject can still take now.">
      {policy.buckets === null ? (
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
    </Card>
  );
}

/** Every rate limit policy. `?policy=` opens the buckets of one. */
export default function Ratelimit(): ReactNode {
  const { client } = useConsole();
  const [params] = useSearchParams();
  const list = usePoll((signal) => client.get<PoliciesView>('/ratelimit/policies', undefined, signal), null);
  const open = params.get('policy');
  const policy = (list.data?.policies ?? []).find((p) => p.name === open);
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
        emptyText="The app has no rate limit policy."
        columns={[
          {
            key: 'name',
            label: 'Policy',
            grow: true,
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
      {policy ? <Buckets policy={policy} /> : null}
    </>
  );
}
