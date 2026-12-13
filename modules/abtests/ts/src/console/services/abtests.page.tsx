/** @jsxImportSource react */
// The A/B tests page of the console: the list of tests, the split editor and the
// results with Wilson and Newcombe intervals.
import { consolePage, CutText, DataGrid, type GridColumn, Link, useConsole, usePoll, useSearchParams, useWrite } from '@launchwrighthq/console/react';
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

type GroupRow = ResultsView['groups'][number];
type GoalRow = ResultsView['goals'][number]['groups'][number];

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

/** The people columns: group, people, exposures, then one count per action of the test. */
function peopleColumns(r: ResultsView | undefined): GridColumn<GroupRow>[] {
  const actions = Object.keys(r?.groups[0]?.actions ?? {});
  return [
    { key: 'group', label: 'Group' },
    { key: 'exposed', label: 'People', kind: 'number' },
    { key: 'impressions', label: 'Exposures', kind: 'number' },
    ...actions.map((a): GridColumn<GroupRow> => ({ key: `action.${a}`, label: a, kind: 'number', render: (g) => g.actions[a] ?? 0 })),
  ];
}

const GOAL_COLUMNS: GridColumn<GoalRow>[] = [
  { key: 'group', label: 'Group' },
  { key: 'reached', label: 'Reached', kind: 'number' },
  { key: 'rate', label: 'Rate', kind: 'number', render: (g) => pct(g.rate) },
  { key: 'interval', label: 'Wilson interval', render: (g) => span(g.interval.low, g.interval.high) },
  {
    key: 'difference',
    label: 'Difference to the first group',
    grow: true,
    render: (g) => (g.difference === null ? '' : `${pct(g.difference.value)} (${span(g.difference.low, g.difference.high)})`),
  },
];

function Results({ name }: { name: string }): ReactNode {
  const { client } = useConsole();
  const poll = usePoll((signal) => client.get<ResultsView>(`/abtests/${encodeURIComponent(name)}`, undefined, signal), null, { key: name });
  const r = poll.data;
  return (
    <Card title="Results" description="Each person counts in the group of the first exposure. Intervals are 95 %.">
      <DataGrid<GroupRow>
        id="abtests.people"
        label={`People of ${name}`}
        plain
        rows={r?.groups}
        error={poll.error}
        onRetry={poll.refresh}
        rowKey={(g) => g.group}
        emptyText="No person saw this test yet."
        columns={peopleColumns(r)}
      />
      {(r?.goals ?? []).map((goal) => (
        <section key={goal.goal}>
          <p>
            Goal {goal.goal}
            {goal.stillOpen > 0 ? `, ${goal.stillOpen} still open` : ''}
          </p>
          <DataGrid<GoalRow> id={`abtests.goal.${goal.goal}`} label={`Goal ${goal.goal}`} plain rows={goal.groups} rowKey={(g) => g.group} columns={GOAL_COLUMNS} />
        </section>
      ))}
    </Card>
  );
}

/** The test cell: the name links to the test, and the summary sits below it. */
function TestCell({ test, open }: { test: TestRowView; open: string | null }): ReactNode {
  return (
    <span className="lw-console-lines">
      <CutText text={test.name}>
        <Link to={`/abtests?name=${encodeURIComponent(test.name)}`} aria-current={open === test.name ? 'true' : undefined}>
          {test.name}
        </Link>
      </CutText>
      <CutText text={test.summary} />
    </span>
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
      <DataGrid<TestRowView>
        id="abtests"
        label="A/B tests"
        plain
        rows={list.data}
        error={list.error}
        onRetry={list.refresh}
        rowKey={(t) => t.name}
        emptyText="The catalog has no A/B test."
        columns={[
          { key: 'name', label: 'Test', grow: true, render: (t) => <TestCell test={t} open={open} /> },
          { key: 'state', label: 'State', kind: 'status', render: (t) => <Badge tone={t.split.enabled ? 'primary' : 'tertiary'}>{t.split.enabled ? 'on' : 'off'}</Badge> },
          { key: 'split', label: 'Split', render: (t) => t.groups.map((g) => `${g} ${t.split.weights[g] ?? 0}`).join(' / ') },
          { key: 'exposed', label: 'People', kind: 'number' },
        ]}
      />
      {test ? (
        <>
          <SplitCard key={`${test.name}:${JSON.stringify(test.split)}`} test={test} onSaved={() => list.refresh()} />
          <Results name={test.name} />
        </>
      ) : null}
    </>
  );
}
