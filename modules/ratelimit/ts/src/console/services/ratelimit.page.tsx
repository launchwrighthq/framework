/** @jsxImportSource react */
// The rate limits page of the console: each policy with its algorithm, limit, window and store, and
// the current buckets of the policy that `?policy=` opens.
import { consolePage, Link, useConsole, usePoll, useSearchParams } from '@launchwrighthq/console/react';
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

function Buckets({ policy }: { policy: PolicyRowView }): ReactNode {
  return (
    <Card title={`Buckets of ${policy.name}`} description="The current buckets, one per subject. Remaining is what the subject can still take now.">
      {policy.buckets === null ? (
        <p>The store {policy.store} cannot list its buckets.</p>
      ) : (
        <table className="lw-console-table" aria-label={`Buckets of ${policy.name}`}>
          <thead>
            <tr>
              <th scope="col">Subject</th>
              <th scope="col">Remaining</th>
              <th scope="col">Full again at</th>
            </tr>
          </thead>
          <tbody>
            {policy.buckets.map((b) => (
              <tr key={b.subject}>
                <td>{b.subject}</td>
                <td>{b.remaining}</td>
                <td>{b.resetAt}</td>
              </tr>
            ))}
          </tbody>
        </table>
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
  const policies = list.data?.policies ?? [];
  const policy = policies.find((p) => p.name === open);
  return (
    <>
      {list.error ? <p className="lw-console-form-error">{list.error.message}</p> : null}
      <table className="lw-console-table" aria-label="Rate limit policies">
        <thead>
          <tr>
            <th scope="col">Policy</th>
            <th scope="col">Algorithm</th>
            <th scope="col">Limit</th>
            <th scope="col">Keyed by</th>
            <th scope="col">Store</th>
            <th scope="col">On store error</th>
          </tr>
        </thead>
        <tbody>
          {policies.map((p) => (
            <tr key={p.name}>
              <td>
                <Link to={`/ratelimit?policy=${encodeURIComponent(p.name)}`} aria-current={open === p.name ? 'true' : undefined}>
                  {p.name}
                </Link>
              </td>
              <td>{p.algorithm}</td>
              <td>{`${p.limit} per ${windowText(p.windowMs)}`}</td>
              <td>{p.by === 'function' ? 'a function' : p.by.join(', ')}</td>
              <td>{p.store}</td>
              <td>
                <Badge tone={p.onStoreError === 'deny' ? 'primary' : 'tertiary'}>{p.onStoreError}</Badge>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {policy ? <Buckets policy={policy} /> : null}
    </>
  );
}
