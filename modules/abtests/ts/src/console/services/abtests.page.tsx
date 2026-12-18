/** @jsxImportSource react */
// The A/B tests page of the console: the list of tests, the results with Wilson and Newcombe
// intervals in a sheet, and the split editor in a dialog.
import { consolePage, CutText, DataGrid, FormField, type GridColumn, Icon, Link, refreshAll, StatePill, useConsole, usePoll, useSearchParams, useWrite } from '@launchwrighthq/console/react';
import { Button, Dialog, EmptyState, Sheet, Toggle, useKitClass } from '@launchwrighthq/ui/react';
import { type FormEvent, type ReactNode, useMemo, useState } from 'react';
import type { ResultsView, TestRowView } from '../http/abtests.mts';

export const meta = consolePage({
  path: '/abtests',
  permission: 'abtests.read',
  scope: 'platform',
  nav: { group: 'engage', parent: 'content', label: 'console.nav.abtests', icon: 'layers', order: 30 },
});

const pct = (n: number): string => `${(n * 100).toFixed(1)} %`;
const span = (low: number, high: number): string => `${pct(low)} to ${pct(high)}`;

type GroupRow = ResultsView['groups'][number];
type GoalRow = ResultsView['goals'][number]['groups'][number];

/** What the split dialog edits. */
interface Split {
  enabled: boolean;
  weights: Record<string, number>;
  reason: string;
}

const REASON_MAX = 500;

/** The errors of a split: the weights add up to 100, and the change has a reason. */
function splitErrors(split: Split, groups: readonly string[]): { weights?: string; reason?: string } {
  const sum = groups.reduce((s, g) => s + (split.weights[g] ?? 0), 0);
  return {
    ...(sum === 100 ? {} : { weights: `The weights add up to 100, not ${sum}.` }),
    ...(split.reason.trim() === '' ? { reason: 'Give the reason of the change.' } : split.reason.length > REASON_MAX ? { reason: `Keep the reason to ${REASON_MAX} characters.` } : {}),
  };
}

/** The split editor in a dialog: on or off, one weight per group, and the reason of the change. */
function SplitDialog({ test, onClose }: { test: TestRowView; onClose: () => void }): ReactNode {
  const { client, t } = useConsole();
  const k = useKitClass('input');
  const [split, setSplit] = useState<Split>({ enabled: test.split.enabled, weights: { ...test.split.weights }, reason: '' });
  const [checked, setChecked] = useState(false);
  const write = useWrite(() => client.put(`/abtests/${encodeURIComponent(test.name)}`, { ...split, reason: split.reason.trim() }), {
    onDone: () => {
      refreshAll();
      onClose();
    },
  });
  const errors = checked ? splitErrors(split, test.groups) : {};
  const sum = test.groups.reduce((s, g) => s + (split.weights[g] ?? 0), 0);
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    setChecked(true);
    if (Object.keys(splitErrors(split, test.groups)).length === 0) void write.run();
  };
  return (
    <Dialog open onClose={onClose} title={`Split of ${test.name}`} description="The first group is served while the test is off." className="lw-console-form-dialog">
      <form className="lw-console-form lw-console-overlay-form" onSubmit={submit} noValidate>
        <Toggle label="On" checked={split.enabled} onChange={(enabled) => setSplit({ ...split, enabled })} />
        {test.groups.map((g) => (
          <FormField key={g} label={g} hint="Percent of the people.">
            {(control) => (
              <input
                {...control}
                className={k('field')}
                type="number"
                inputMode="numeric"
                min={0}
                max={100}
                value={split.weights[g] ?? 0}
                onChange={(e) => setSplit({ ...split, weights: { ...split.weights, [g]: Number(e.currentTarget.value) } })}
              />
            )}
          </FormField>
        ))}
        <p aria-live="polite" className={errors.weights === undefined ? 'lw-console-field-hint' : 'lw-console-field-error'}>
          {errors.weights ?? `Sum: ${sum}`}
        </p>
        <FormField label="Reason" error={errors.reason} count={{ length: split.reason.length, max: REASON_MAX }}>
          {(control) => <input {...control} className={k('field')} value={split.reason} onChange={(e) => setSplit({ ...split, reason: e.currentTarget.value })} />}
        </FormField>
        <div className="lw-console-actions lw-console-overlay-actions">
          <Button variant="secondary" onClick={onClose}>
            {t('console.form.cancel')}
          </Button>
          <Button type="submit" loading={write.busy}>
            Save split
          </Button>
        </div>
      </form>
    </Dialog>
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

/** The results of one test: people per group, then one table per goal. */
function Results({ name }: { name: string }): ReactNode {
  const { client } = useConsole();
  const poll = usePoll((signal) => client.get<ResultsView>(`/abtests/${encodeURIComponent(name)}`, undefined, signal), null, { key: name });
  const r = poll.data;
  return (
    <div className="lw-console-stack">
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
          <h3>
            Goal {goal.goal}
            {goal.stillOpen > 0 ? `, ${goal.stillOpen} still open` : ''}
          </h3>
          <DataGrid<GoalRow> id={`abtests.goal.${goal.goal}`} label={`Goal ${goal.goal}`} plain rows={goal.groups} rowKey={(g) => g.group} columns={GOAL_COLUMNS} />
        </section>
      ))}
    </div>
  );
}

/** The test cell: the name links to the results, and the summary sits below it. */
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

const splitText = (t: TestRowView): string => t.groups.map((g) => `${g} ${t.split.weights[g] ?? 0}`).join(' / ');

const COLUMNS = (open: string | null): GridColumn<TestRowView>[] => [
  { key: 'name', label: 'Test', grow: true, sortable: true, render: (t) => <TestCell test={t} open={open} /> },
  { key: 'state', label: 'Status', render: (t) => <StatePill tone={t.split.enabled ? 'success' : 'neutral'}>{t.split.enabled ? 'On' : 'Off'}</StatePill> },
  { key: 'split', label: 'Split', render: splitText },
  { key: 'exposed', label: 'People', kind: 'number', sortable: true },
];

/** A catalog with no test: tests live in the code of the app. */
function NoTests(): ReactNode {
  return (
    <EmptyState
      className="lw-console-empty"
      title={
        <>
          <Icon name="flask-conical" size={20} /> The catalog has no A/B test.
        </>
      }
      description="The app declares its tests in code. A new test shows here after the next deploy."
      actions={
        <Button variant="secondary" size="sm" onClick={refreshAll}>
          <Icon name="refresh-cw" size={16} />
          Refresh
        </Button>
      }
    />
  );
}

/** Every test of the catalog. `?name=` opens the results of one in a sheet. */
export default function Abtests(): ReactNode {
  const { client, can, t } = useConsole();
  const [params, setParams] = useSearchParams();
  const list = usePoll((signal) => client.get<TestRowView[]>('/abtests', undefined, signal), null);
  const [editing, setEditing] = useState<string | null>(null);
  const open = params.get('name');
  const tests = list.data ?? [];
  const shown = tests.find((r) => r.name === open);
  const edited = tests.find((r) => r.name === editing);
  const columns = useMemo(() => COLUMNS(open), [open]);
  const writer = can('abtests.write');
  const close = (): void => {
    const next = new URLSearchParams(params);
    next.delete('name');
    setParams(next);
  };
  if (list.data?.length === 0) return <NoTests />;
  return (
    <>
      <DataGrid<TestRowView>
        id="abtests"
        label="A/B tests"
        plain
        rows={list.data}
        error={list.error}
        onRetry={list.refresh}
        rowKey={(r) => r.name}
        columns={columns}
        {...(writer ? { rowActions: (r: TestRowView) => [{ id: 'split', label: 'Edit split', run: () => setEditing(r.name) }] } : {})}
      />
      <Sheet open={shown !== undefined} onClose={close} closeLabel={t('console.form.close')} title={shown === undefined ? '' : `Results of ${shown.name}`} description="Each person counts in the group of the first exposure. Intervals are 95 %.">
        {shown === undefined ? null : (
          <>
            {writer ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  close();
                  setEditing(shown.name);
                }}
              >
                <Icon name="sliders-horizontal" size={16} />
                Edit split
              </Button>
            ) : null}
            <Results name={shown.name} />
          </>
        )}
      </Sheet>
      {edited === undefined ? null : <SplitDialog key={`${edited.name}:${JSON.stringify(edited.split)}`} test={edited} onClose={() => setEditing(null)} />}
    </>
  );
}
