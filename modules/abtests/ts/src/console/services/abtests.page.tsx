/** @jsxImportSource react */
// The A/B tests page of the console: the list of tests, the split editor and the
// results with Wilson and Newcombe intervals.
import { consolePage, Link, useConsole, usePoll, useSearchParams, useWrite } from '@launchwrighthq/console/react';
import { Badge, Button, Card, Input, Toggle } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import type { ResultsView, TestRowView } from '../http/abtests.mts';

export const meta = consolePage({
  path: '/abtests',
  permission: 'abtests.read',
  scope: 'platform',
  nav: { group: 'overview', label: 'A/B tests', icon: 'flask', order: 20 },
});

const pct = (n: number): string => `${(n * 100).toFixed(1)} %`;
const span = (low: number, high: number): string => `${pct(low)} to ${pct(high)}`;

/** The split editor: on or off, one weight per group, and the reason of the change. */
function SplitCard({ test, onSaved }: { test: TestRowView; onSaved: () => void }): ReactNode {
  const { client } = useConsole();
  const [enabled, setEnabled] = useState(test.split.enabled);
  const [weights, setWeights] = useState<Record<string, number>>(test.split.weights);
  const [reason, setReason] = useState('');
  const sum = Object.values(weights).reduce((s, w) => s + w, 0);
  const write = useWrite(() => client.put(`/abtests/${encodeURIComponent(test.name)}`, { enabled, weights, reason }), { onDone: onSaved });
  return (
    <Card title="Split" description="The weights add up to 100. The first group is served while the test is off.">
      <Toggle label="On" checked={enabled} onChange={setEnabled} />
      {test.groups.map((g) => (
        <Input
          key={g}
          label={g}
          type="number"
          min={0}
          max={100}
          value={weights[g] ?? 0}
          onChange={(e) => setWeights({ ...weights, [g]: Number(e.currentTarget.value) })}
        />
      ))}
      <p aria-live="polite">Sum: {sum}</p>
      <Input label="Reason" value={reason} onChange={(e) => setReason(e.currentTarget.value)} />
      {write.error ? <p className="lw-console-form-error">{write.error.message}</p> : null}
      <Button onClick={() => void write.run()} disabled={write.busy || sum !== 100 || reason.trim() === ''}>
        Save split
      </Button>
    </Card>
  );
}

function Results({ name }: { name: string }): ReactNode {
  const { client } = useConsole();
  const poll = usePoll((signal) => client.get<ResultsView>(`/abtests/${encodeURIComponent(name)}`, undefined, signal), null, { key: name });
  const r = poll.data;
  return (
    <Card title="Results" description="Each person counts in the group of the first exposure. Intervals are 95 %.">
      {poll.error ? <p className="lw-console-form-error">{poll.error.message}</p> : null}
      {r ? (
        <>
          <table className="lw-console-table" aria-label={`People of ${name}`}>
            <thead>
              <tr>
                <th scope="col">Group</th>
                <th scope="col">People</th>
                <th scope="col">Exposures</th>
                {Object.keys(r.groups[0]?.actions ?? {}).map((a) => (
                  <th scope="col" key={a}>
                    {a}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {r.groups.map((g) => (
                <tr key={g.group}>
                  <td>{g.group}</td>
                  <td>{g.exposed}</td>
                  <td>{g.impressions}</td>
                  {Object.entries(g.actions).map(([a, n]) => (
                    <td key={a}>{n}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {r.goals.map((goal) => (
            <table className="lw-console-table" aria-label={`Goal ${goal.goal}`} key={goal.goal}>
              <caption>
                Goal {goal.goal}
                {goal.stillOpen > 0 ? `, ${goal.stillOpen} still open` : ''}
              </caption>
              <thead>
                <tr>
                  <th scope="col">Group</th>
                  <th scope="col">Reached</th>
                  <th scope="col">Rate</th>
                  <th scope="col">Wilson interval</th>
                  <th scope="col">Difference to the first group</th>
                </tr>
              </thead>
              <tbody>
                {goal.groups.map((g) => (
                  <tr key={g.group}>
                    <td>{g.group}</td>
                    <td>{g.reached}</td>
                    <td>{pct(g.rate)}</td>
                    <td>{span(g.interval.low, g.interval.high)}</td>
                    <td>{g.difference === null ? '' : `${pct(g.difference.value)} (${span(g.difference.low, g.difference.high)})`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ))}
        </>
      ) : null}
    </Card>
  );
}

/** Every test of the catalog. `?name=` opens the split editor and the results of one. */
export default function Abtests(): ReactNode {
  const { client } = useConsole();
  const [params] = useSearchParams();
  const list = usePoll((signal) => client.get<TestRowView[]>('/abtests', undefined, signal), null);
  const open = params.get('name');
  const test = (list.data ?? []).find((t) => t.name === open);
  return (
    <>
      <table className="lw-console-table" aria-label="A/B tests">
        <thead>
          <tr>
            <th scope="col">Test</th>
            <th scope="col">State</th>
            <th scope="col">Split</th>
            <th scope="col">People</th>
          </tr>
        </thead>
        <tbody>
          {(list.data ?? []).map((t) => (
            <tr key={t.name}>
              <td>
                <Link to={`/abtests?name=${encodeURIComponent(t.name)}`} aria-current={open === t.name ? 'true' : undefined}>
                  {t.name}
                </Link>
                <div>{t.summary}</div>
              </td>
              <td>
                <Badge tone={t.split.enabled ? 'primary' : 'tertiary'}>{t.split.enabled ? 'on' : 'off'}</Badge>
              </td>
              <td>{t.groups.map((g) => `${g} ${t.split.weights[g] ?? 0}`).join(' / ')}</td>
              <td>{t.exposed}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {test ? (
        <>
          <SplitCard key={`${test.name}:${JSON.stringify(test.split)}`} test={test} onSaved={() => list.refresh()} />
          <Results name={test.name} />
        </>
      ) : null}
    </>
  );
}
