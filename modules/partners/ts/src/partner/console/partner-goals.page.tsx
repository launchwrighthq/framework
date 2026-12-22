/** @jsxImportSource react */
// The Goals page of the partner console: the numbered goals with their condition and the users who
// met each, "Show removed", and the goal sheet over the condition registry. A met goal is locked:
// only its name changes. A price in the terms locks a goal for the partner and not for an operator.
// The server refuses a removal that an integration needs.
import { consolePage, DataGrid, FormField, PrimaryAction, type RowAction, StatePill, TimeCell, useConsole, usePoll, useWrite } from '@launchwrighthq/console/react';
import { Button, Checkbox, Input, RadioGroup, Sheet, useKitClass } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { count } from './figures.tsx';
import { useIntegrations } from './integrations-data.tsx';
import { PanelHead } from './panel-head.tsx';
import { usePartnerScope } from './scope.tsx';
import { partnerNav } from './top-entries.mts';

export const meta = consolePage({
  path: '/goals',
  permission: 'goals.read',
  kinds: ['partner'],
  title: 'Goals',
  nav: partnerNav('goals'),
});

export interface GoalRow {
  number: number;
  name: string;
  condition: { kind: string; params: Record<string, unknown> };
  met: number;
  /** A user met the goal. */
  locked: boolean;
  /** The terms in force pay for the goal. */
  priced: boolean;
  removed: boolean;
  createdAt: string;
}

export interface Condition {
  name: string;
  label: string;
  /** The JSON schema of the parameters. */
  params: { properties?: Record<string, { type?: string; minimum?: number; maximum?: number; description?: string }>; required?: string[] };
}

const GOAL_NAME_MAX = 40;

export const GOAL_REFUSALS: Record<string, string> = {
  'partners.goal.locked': 'Somebody met this goal: only its name changes.',
  'partners.goal.priced': 'This goal has a price in the terms: only its name changes.',
  'partners.goal.needed': 'An integration reports this goal. Change the integration first.',
  'partners.goal.cap': 'The partner has the most goals it may have.',
  'partners.goal.condition': 'The condition or its values are wrong.',
  'partners.goal.duplicate': 'A goal with this condition exists.',
  'partners.goal.payments': 'A goal on payments needs the right to see payments.',
  'partners.goal.name': 'A goal name has 1 to 40 characters.',
};

const PRICE_LOCK = 'It has a price: only its name changes.';

/** Why only the name of a goal changes for the viewer, or null when its condition changes too. */
export function lockReason(g: Pick<GoalRow, 'locked' | 'priced'>, viewer: { operator: boolean }): string | null {
  if (g.locked) return 'A user met it: only its name changes.';
  return g.priced && !viewer.operator ? PRICE_LOCK : null;
}

/** The line under the name of a goal: its lock, or for an operator the lock that the partner has. */
function lockNote(g: GoalRow, viewer: { operator: boolean }): string | null {
  if (g.removed) return null;
  return lockReason(g, viewer) ?? (g.priced ? 'It has a price: the partner changes only its name.' : null);
}

/** What a removal does to the goal and its number. */
function removalNote(g: GoalRow): string {
  if (g.priced) return 'Its price ends now, in a new version of the terms. The goal shows under Show removed.';
  return g.locked ? 'The goal keeps its facts and shows under Show removed.' : 'Nobody met it, so its number is free again.';
}

/** The condition in words: its label and its parameters. */
export function conditionText(c: GoalRow['condition'], conditions: readonly Condition[]): string {
  const label = conditions.find((k) => k.name === c.kind)?.label ?? c.kind;
  const params = Object.entries(c.params).map(([k, v]) => `${k} ${String(v)}`);
  return params.length === 0 ? label : `${label}: ${params.join(', ')}`;
}

function ParamFields({ condition, value, onChange }: { condition: Condition; value: Record<string, unknown>; onChange: (v: Record<string, unknown>) => void }): ReactNode {
  return Object.entries(condition.params.properties ?? {}).map(([key, p]) =>
    p.type === 'boolean' ? (
      <Checkbox key={key} label={key} checked={value[key] === true} onChange={(e) => onChange({ ...value, [key]: e.target.checked })} />
    ) : (
      <Input
        key={key}
        label={key}
        hint={p.description}
        type={p.type === 'number' || p.type === 'integer' ? 'number' : 'text'}
        min={p.minimum}
        max={p.maximum}
        value={value[key] === undefined ? '' : String(value[key])}
        onChange={(e) => onChange({ ...value, [key]: p.type === 'number' || p.type === 'integer' ? Number(e.currentTarget.value) : e.currentTarget.value })}
      />
    ),
  );
}

/** The sheet of a new goal, or of a goal edit: only the name of a locked goal changes. */
function GoalSheet({ conditions, goal, onClose, onDone }: { conditions: readonly Condition[]; goal?: GoalRow; onClose: () => void; onDone: () => void }): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const [kind, setKind] = useState(goal?.condition.kind ?? conditions[0]?.name ?? '');
  const [params, setParams] = useState<Record<string, unknown>>(goal?.condition.params ?? {});
  const [name, setName] = useState<string | null>(goal?.name ?? null);
  const inputClass = useKitClass('input');
  const lock = goal === undefined ? null : lockReason(goal, scope);
  const condition = conditions.find((c) => c.name === kind);
  const shownName = name ?? (condition === undefined ? '' : conditionText({ kind, params }, conditions).slice(0, 40));
  const save = useWrite(
    () => {
      const body = { name: shownName, ...(lock !== null ? {} : { condition: { kind, params } }) };
      return goal === undefined ? client.post(scope.path('/goals'), body) : client.request('PATCH', scope.path(`/goals/${goal.number}`), { body });
    },
    { done: goal === undefined ? 'The goal is added.' : 'The goal is saved.', refusals: GOAL_REFUSALS, onDone },
  );
  return (
    <Sheet open onClose={onClose} title={goal === undefined ? 'New goal' : `Goal ${goal.number}`} description={goal === undefined ? 'The number is given on Save.' : undefined}>
      {goal !== undefined && lock !== null ? (
        <>
          <p>{conditionText(goal.condition, conditions)}</p>
          <small>{lock}</small>
        </>
      ) : (
        <>
          <RadioGroup
            legend="Condition"
            value={kind}
            onChange={(next) => {
              setKind(next);
              setParams({});
            }}
            items={conditions.map((c) => ({ value: c.name, label: c.label }))}
          />
          {condition !== undefined ? <ParamFields condition={condition} value={params} onChange={setParams} /> : null}
        </>
      )}
      <FormField label="Name" info="Filled from the condition until you type." hint="1 to 40 characters." count={{ length: shownName.length, max: GOAL_NAME_MAX }}>
        {(control) => <input {...control} className={inputClass('field')} maxLength={GOAL_NAME_MAX} value={shownName} onChange={(e) => setName(e.currentTarget.value)} />}
      </FormField>
      <div className="lw-console-actions lw-partners-sheet-actions">
        <Button onClick={() => void save.run()} disabled={save.busy || shownName.trim() === '' || kind === ''}>
          Save
        </Button>
      </div>
    </Sheet>
  );
}

/** The Goals panel, for the partner console and the Goals tab of the operator. */
export function GoalsPanel({ level = 1 }: { level?: 1 | 2 }): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const [removed, setRemoved] = useState(false);
  const [sheet, setSheet] = useState<GoalRow | 'new' | null>(null);
  const list = usePoll((signal) => client.get<{ rows: GoalRow[]; max: number }>(scope.path('/goals'), { removed }, signal), null, { key: `${scope.path('')}:${removed}` });
  const conditions = usePoll((signal) => client.get<{ rows: Condition[] }>(scope.path('/goals/conditions'), undefined, signal), null, { key: scope.path('') });
  const known = conditions.data?.rows ?? [];
  const integrations = useIntegrations().data?.rows ?? [];
  const reporters = (g: GoalRow): string => integrations.filter((i) => i.goals.includes(g.number)).map((i) => i.name).join(', ') || '-';
  const write = scope.canWrite('goals.write');
  const remove = useWrite((g: GoalRow) => client.request('DELETE', scope.path(`/goals/${g.number}`)), { done: 'The goal is removed.', refusals: GOAL_REFUSALS, onDone: list.refresh });
  const live = list.data?.rows.filter((g) => !g.removed).length;
  const actions = (g: GoalRow): RowAction[] =>
    !write || g.removed
      ? []
      : [
          { id: 'edit', label: lockReason(g, scope) !== null ? 'Rename' : 'Edit', run: () => setSheet(g) },
          ...(g.priced && !scope.operator ? [] : [{ id: 'remove', label: 'Remove', danger: true, confirm: { title: `Remove ${g.name}?`, body: removalNote(g), danger: true }, run: async () => {
              await remove.run(g);
            },
          }]),
        ];
  const create = write && known.length > 0 && (live ?? 0) < (list.data?.max ?? 0) ? { label: 'New goal', onClick: () => setSheet('new') } : undefined;
  return (
    <>
      <PanelHead level={level} title="Goals" status={live !== undefined ? <StatePill tone="neutral">{`${live} live`}</StatePill> : null} {...(create === undefined ? {} : { primary: create })} />
      <DataGrid<GoalRow>
        id="partner-goals"
        label="Goals"
        rows={list.data?.rows}
        error={list.error}
        onRetry={list.refresh}
        rowKey={(g) => String(g.number)}
        emptyText="No goals yet."
        emptyIcon="circle-check"
        emptyDescription="A goal counts the users who reach a step, such as a first payment."
        emptyAction={create === undefined || removed ? undefined : <PrimaryAction {...create} />}
        rowActions={actions}
        toolbar={<Checkbox label="Show removed" checked={removed} onChange={(e) => setRemoved(e.target.checked)} />}
        columns={[
          { key: 'number', label: '#', width: 56, sortable: true },
          {
            key: 'name',
            label: 'Name',
            sortable: true,
            render: (g) => (
              <span className="lw-partners-stack">
                <span>
                  {g.name} {lockReason(g, scope) !== null ? <StatePill tone="info">Locked</StatePill> : null} {g.removed ? <StatePill tone="error">Removed</StatePill> : null}
                </span>
                {lockNote(g, scope) !== null ? <small>{lockNote(g, scope)}</small> : null}
              </span>
            ),
          },
          { key: 'condition', label: 'Condition', grow: true, render: (g) => conditionText(g.condition, known) },
          { key: 'met', label: 'Met by', sortable: true, render: (g) => count(g.met) },
          { key: 'integrations', label: 'Integrations', render: reporters },
          { key: 'createdAt', label: 'Created', sortable: true, render: (g) => <TimeCell at={g.createdAt} /> },
        ]}
      />
      {sheet !== null ? (
        <GoalSheet
          conditions={known}
          {...(sheet === 'new' ? {} : { goal: sheet })}
          onClose={() => setSheet(null)}
          onDone={() => {
            setSheet(null);
            list.refresh();
          }}
        />
      ) : null}
    </>
  );
}

export default function PartnerGoals(): ReactNode {
  return <GoalsPanel />;
}
