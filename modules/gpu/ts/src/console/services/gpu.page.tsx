/** @jsxImportSource react */
// The GPU page of the console: the limits of one environment, their use, and the panels that change
// them. `?environment=` picks the environment, and `?edit=group.video` opens a panel.
import { ActionButton, canReadPeople, consolePage, Icon, Link, lookupPeople, PageHeader, type Person, useConsole, usePoll, useSearchParams } from '@launchwrighthq/console/react';
import { Alert, Button, EmptyState, ListSkeleton, relativeTime, Select, StatCard, useNow } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { moneyText } from '../../services/money-text.mts';
import type { SettingChange } from '../../services/setting-change.mts';
import { parseSettingKey } from '../../services/setting-keys.mts';
import type { FleetState } from '../../services/state.mts';
import type { FleetView, SavedValueView } from '../http/state.mts';
import { GPU_CSS } from './gpu-css.mts';
import { InfoLine, SettingsPanel } from './gpu-panel.tsx';
import { Bar, currenciesOf, spendTone } from './gpu-parts.tsx';
import { type Review, ReviewDialog } from './gpu-review.tsx';
import { GroupsTable, LimitsTable, MachinesTable, PoolsTable } from './gpu-tables.tsx';
import { modeOf, parseTarget, type Target, targetText } from './gpu-target.mts';
import { amountsText, isStale, listText, mainCurrency, plural, untilReset } from './gpu-text.mts';

export const meta = consolePage({
  path: '/gpu',
  permission: 'gpu.read',
  scope: 'platform',
  nav: { group: 'platform', parent: 'operations', label: 'console.nav.gpu', icon: 'server-cog', order: 50 },
});

/** The time between two reads of the state. */
const POLL_MS = 10_000;

const ALL: Target = { level: 'limit', name: '' };

/** The groups with an unused share, as `$7.90 kept for chat`. */
function keptText(state: FleetState): string | undefined {
  const kept = state.limits.filter((limit) => limit.level === 'group' && Object.values(limit.kept?.daily ?? {}).some((minor) => minor > 0));
  const total = state.limits.find((limit) => limit.level === 'environment')?.kept?.daily ?? {};
  return kept.length === 0 ? undefined : `${amountsText(total, mainCurrency(state))} kept for ${listText(kept.map((limit) => limit.name))}`;
}

function Figure({ value, more }: { value: string; more: string }): ReactNode {
  return (
    <span className="lw-gpu-figure">
      {value} <small>{more}</small>
    </span>
  );
}

function Totals({ state, onEdit }: { state: FleetState; onEdit: () => void }): ReactNode {
  const total = state.limits.find((limit) => limit.level === 'environment');
  const paid = state.hosts.filter((host) => !host.owned);
  const costs: Record<string, number> = {};
  for (const host of paid) costs[host.currency] = (costs[host.currency] ?? 0) + host.priceMinor;
  if (total === undefined) return null;
  const kept = keptText(state);
  const edit = (
    <button type="button" className="lw-gpu-link" onClick={onEdit}>
      Limits
    </button>
  );
  return (
    <div className="lw-gpu-stats">
      <StatCard
        label="Spent today"
        corner={edit}
        value={currenciesOf(state, total).map((currency, place) => {
          const most = total.daily?.[currency];
          const more = most === undefined ? 'No daily limit' : `of ${moneyText(most, currency)}`;
          return <Figure key={currency} value={moneyText(total.spent[currency] ?? 0, currency)} more={place === 0 && kept !== undefined ? `${more}, ${kept}` : more} />;
        })}
        hint={Object.entries(total.daily ?? {}).map(([currency, most]) => (
          <Bar key={currency} label={`Spent today in ${currency}`} used={total.spent[currency] ?? 0} most={most} tone={spendTone(state, total)} />
        ))}
      />
      <StatCard
        label="GPUs in use"
        value={<Figure value={String(total.gpus)} more={total.maxGpus === null ? 'No limit' : `of ${total.maxGpus}`} />}
        hint={total.maxGpus === null ? undefined : <Bar label="GPUs in use" used={total.gpus} most={total.maxGpus} tone="normal" />}
      />
      <StatCard label="Cost now" value={<Figure value={amountsText(costs, mainCurrency(state))} more={`an hour, on ${plural(paid.length, 'machine')}`} />} />
    </div>
  );
}

interface HeaderProps {
  view: FleetView;
  environment: string;
  state: FleetState | null;
  editable: boolean;
  onEnvironment: (name: string) => void;
  onMode: (mode: 'run' | 'hold' | 'stop') => void;
}

/** The environment and the switches of the whole fleet. */
function Header({ view, environment, state, editable, onEnvironment, onMode }: HeaderProps): ReactNode {
  const now = useNow();
  const mode = state === null ? 'run' : modeOf(state, ALL);
  return (
    <PageHeader
      description={`Limits reset at 00:00 UTC, in ${untilReset(now)}.`}
      actions={
        <>
          {view.environments.length === 0 ? null : (
            <Select
              className="lw-gpu-environment"
              label="Environment"
              value={environment}
              options={view.environments.map(({ name }) => ({ value: name, label: name }))}
              onChange={(event) => onEnvironment(event.currentTarget.value)}
            />
          )}
          {!editable || state === null || mode === 'run' ? null : (
            <ActionButton icon="play" variant="secondary" onClick={() => onMode('run')}>
              Resume
            </ActionButton>
          )}
          {!editable || state === null || mode !== 'run' ? null : (
            <ActionButton icon="clock" variant="secondary" onClick={() => onMode('hold')}>
              Hold new machines
            </ActionButton>
          )}
          {!editable || state === null || mode === 'stop' ? null : (
            <ActionButton icon="x" variant="secondary" onClick={() => onMode('stop')}>
              Stop all GPUs
            </ActionButton>
          )}
        </>
      }
    />
  );
}

/** What needs a look: a silent control process, a stopped fleet, rows with no owner and the notes of the plan. */
function Notices({ state, saved, editable }: { state: FleetState; saved: readonly SavedValueView[]; editable: boolean }): ReactNode {
  const now = useNow();
  const mode = modeOf(state, ALL);
  const waiting = saved.filter((value) => Date.parse(value.updatedAt) > Date.parse(state.at)).length;
  return (
    <>
      {isStale(state, now) ? (
        <Alert tone="warning" title="The GPU control process does not report.">
          Its last pass was {relativeTime(Date.parse(state.at), now, 'en')}. The values below are from then, and no limit is checked until it runs again.
        </Alert>
      ) : null}
      {mode === 'run' ? null : (
        <Alert tone="warning" title={mode === 'hold' ? 'New machines are on hold.' : 'All GPUs are stopped.'}>
          {mode === 'hold' ? 'The running machines go on. No group rents a new one.' : 'No group runs or rents a machine.'}
        </Alert>
      )}
      {waiting > 0 ? <InfoLine>{plural(waiting, 'saved change')} apply in the next pass of the control process.</InfoLine> : null}
      {editable ? null : <InfoLine>You can read these settings and not change them.</InfoLine>}
      {state.unclaimedRows > 0 ? <InfoLine>{plural(state.unclaimedRows, 'machine')} in the database name no environment. No control process counts them.</InfoLine> : null}
      {state.notes.map((note) => (
        <InfoLine key={note}>{note}</InfoLine>
      ))}
    </>
  );
}

/** The saved settings of a group, pool, card, supplier or service that left the plan. */
function Unused({ state, saved, editable, onRemove }: { state: FleetState; saved: readonly SavedValueView[]; editable: boolean; onRemove: (key: string) => void }): ReactNode {
  const [shown, setShown] = useState(false);
  if (state.unused.length === 0) return null;
  const levels = new Set(state.unused.map((key) => parseSettingKey(key)?.level));
  const what = levels.size === 1 ? `a ${[...levels][0] ?? 'name'}` : 'a name';
  const one = state.unused.length === 1;
  return (
    <div className="lw-gpu-section">
      <InfoLine>
        {plural(state.unused.length, 'saved setting')} {one ? 'names' : 'name'} {what} that the plan no longer has.
        <button type="button" className="lw-gpu-link" aria-expanded={shown} onClick={() => setShown(!shown)}>
          {shown ? 'Hide them' : 'Show them'}
        </button>
      </InfoLine>
      {!shown ? null : (
        <ul className="lw-gpu-effects" aria-label="Unused settings">
          {state.unused.map((key) => (
            <li key={key}>
              <Icon name="chevron-right" size={16} />
              <span className="lw-gpu-note">
                <code>{key}</code>
                {editable && saved.some((value) => value.key === key && value.scope === 'environment') ? (
                  <button type="button" className="lw-gpu-link" aria-label={`Remove ${key}`} onClick={() => onRemove(key)}>
                    Remove
                  </button>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }): ReactNode {
  return (
    <section className="lw-gpu-section" aria-label={title}>
      <div className="lw-gpu-head">
        <h2>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

interface FleetProps {
  state: FleetState;
  saved: readonly SavedValueView[];
  editable: boolean;
  href: (target: Target) => string;
  open: (target: Target) => void;
  review: (review: Review) => void;
}

function Fleet({ state, saved, editable, href, open, review }: FleetProps): ReactNode {
  const now = useNow();
  const table = { state, href, open };
  const defaults = (
    <ActionButton icon="sliders-horizontal" variant="secondary" size="sm" onClick={() => open({ level: 'defaults', name: '' })}>
      {editable ? 'Edit defaults' : 'Defaults'}
    </ActionButton>
  );
  return (
    <>
      <Notices state={state} saved={saved} editable={editable} />
      <Totals state={state} onEdit={() => open(ALL)} />
      <Section title="Groups" action={defaults}>
        <GroupsTable {...table} />
      </Section>
      <div className="lw-gpu-columns">
        <Section title="Card types">
          <LimitsTable {...table} level="card" label="Card types" />
        </Section>
        <Section title="Suppliers">
          <LimitsTable {...table} level="supplier" label="Suppliers" />
        </Section>
      </div>
      <Section title="Pools">
        <PoolsTable {...table} />
        {state.services.length === 0 ? null : (
          <div className="lw-gpu-note">
            Services:
            {state.services.map((name) => (
              <Link key={name} to={href({ level: 'service', name })}>
                {name}
              </Link>
            ))}
          </div>
        )}
      </Section>
      <Section title="Machines">
        <MachinesTable state={state} now={now} />
      </Section>
      <Unused state={state} saved={saved} editable={editable} onRemove={(key) => review({ target: ALL, changes: [{ key, value: null }] })} />
    </>
  );
}

/** The names of the people who saved the values. An id with no user stays as it is. */
function usePeople(saved: readonly SavedValueView[]): (id: string) => string {
  const { client, me, can } = useConsole();
  const ids = [...new Set(saved.map((value) => value.updatedBy))].sort();
  const read = usePoll((signal) => lookupPeople(client, ids, signal), null, { key: ids.join(','), skip: ids.length === 0 || !canReadPeople(me.modules, can) });
  const people: Map<string, Person> | undefined = read.data;
  return (id) => people?.get(id)?.name ?? id;
}

function NoState(): ReactNode {
  return (
    <EmptyState
      className="lw-console-empty"
      icon={<Icon name="server-cog" size={24} />}
      title="No GPU control process has reported."
      description="The process lw-fleet control writes the limits, the spend and the machines after each pass."
    />
  );
}

export default function Gpu(): ReactNode {
  const { client, can } = useConsole();
  const [params, setParams] = useSearchParams();
  const [review, setReview] = useState<Review | null>(null);
  const asked = params.get('environment') ?? undefined;
  const poll = usePoll((signal) => client.get<FleetView>('/gpu/state', { environment: asked }, signal), POLL_MS, { key: asked ?? '' });
  const view = poll.data;
  const person = usePeople(view?.saved ?? []);
  const state = view?.state ?? null;
  const editable = can('console.settings.write') && view?.editable === true;
  const withParam = (name: string, value: string | null): URLSearchParams => {
    const next = new URLSearchParams(params);
    if (value === null) next.delete(name);
    else next.set(name, value);
    return next;
  };
  const open = (target: Target): void => setParams(withParam('edit', targetText(target)));
  const close = (): void => setParams(withParam('edit', null));
  const target = state === null ? undefined : parseTarget(state, params.get('edit'));
  const reviewOf = (on: Target, changes: SettingChange[]): void => setReview({ target: on, changes });
  const saved = (): void => {
    setReview(null);
    if (target !== undefined) close();
    poll.refresh();
  };
  const css = (
    <style href="lw-gpu" precedence="default">
      {GPU_CSS}
    </style>
  );
  if (view === undefined) {
    if (poll.error === null) return <ListSkeleton rows={3} />;
    return (
      <Alert tone="error" title="The state of the GPU fleet cannot be read." action={<Button onClick={poll.refresh}>Retry</Button>}>
        {poll.error.message}
      </Alert>
    );
  }
  return (
    <>
      {css}
      <Header
        view={view}
        environment={state?.environment ?? asked ?? ''}
        state={state}
        editable={editable}
        onEnvironment={(name) => {
          const next = withParam('environment', name);
          next.delete('edit');
          setParams(next);
        }}
        onMode={(mode) => reviewOf(ALL, [{ key: 'gpu.limit.mode', value: mode }])}
      />
      {poll.error === null ? null : <Alert tone="error">{poll.error.message}</Alert>}
      {state === null ? <NoState /> : <Fleet state={state} saved={view.saved} editable={editable} href={(to) => `/gpu?${withParam('edit', targetText(to)).toString()}`} open={open} review={setReview} />}
      {state === null || target === undefined ? null : (
        <SettingsPanel key={`${state.environment}:${targetText(target)}`} state={state} saved={view.saved} target={target} editable={editable} person={person} onClose={close} onReview={(changes) => reviewOf(target, changes)} />
      )}
      {state === null ? null : <ReviewDialog state={state} review={review} onBack={() => setReview(null)} onSaved={saved} />}
    </>
  );
}
