/** @jsxImportSource react */
// The Landings tab under Links: the generations left today and New landing, the filters (scope,
// search, state, template), the gallery of the partner's own landings and the public ones, the
// sheet of one landing and the builder. With the builder off (no `llm`, or the switch), the
// partner picks from the gallery only.
import { consolePage, FilterChips, PrimaryAction, useConsole, usePoll } from '@launchwrighthq/console/react';
import { Alert, Badge, Button, Input, ListSkeleton, Select, Tooltip } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { EmptyPanel } from './empty-panel.tsx';
import { LandingBuilder } from './landing-builder.tsx';
import { type BuilderStatusView, cardLine, GenerationsPill, type LandingCard, type LandingList, LandingPillBadge, templateLabel, useBuilderStatus } from './landing-data.tsx';
import { LandingSheet, useLandingWrite } from './landing-sheet.tsx';
import { LinkDialog, type LinkOptions } from './link-dialog.tsx';
import { PanelHead } from './panel-head.tsx';
import { usePartnerScope } from './scope.tsx';
import { partnerNav } from './top-entries.mts';

export const meta = consolePage({
  path: '/links/landings',
  permission: 'links.read',
  kinds: ['partner'],
  title: 'Links',
  nav: partnerNav('links', { label: 'Landings', index: 1 }),
});

const SCOPES = [
  { value: '', label: 'All' },
  { value: 'own', label: 'Yours' },
  { value: 'public', label: 'Public' },
];

const STATES = [
  { value: '', label: 'Any status' },
  { value: 'draft', label: 'Draft' },
  { value: 'review', label: 'In review' },
  { value: 'live', label: 'Live' },
  { value: 'public', label: 'Public' },
  { value: 'rejected', label: 'Rejected' },
];

function Card({ card, status, onOpen }: { card: LandingCard; status: BuilderStatusView | undefined; onOpen: () => void }): ReactNode {
  const title = card.subject.title;
  return (
    <li className="lw-partners-landing-card">
      <button type="button" aria-label={`Open ${title}`} onClick={onOpen}>
        <span className="lw-partners-landing-art" style={card.subject.art !== null ? { backgroundImage: `url(${JSON.stringify(card.subject.art)})` } : undefined}>
          <span className="lw-partners-chips">
            {card.owner === 'own' ? <Badge>Yours</Badge> : null}
            <LandingPillBadge card={card} />
          </span>
          <strong>{title}</strong>
        </span>
        <span className="lw-partners-stack">
          <span>{title}</span>
          <small>{cardLine(card, templateLabel(status, card.template))}</small>
        </span>
      </button>
    </li>
  );
}

function NewLanding({ status, onNew }: { status: BuilderStatusView; onNew: () => void }): ReactNode {
  const g = status.generations;
  if (g !== null && g.used < g.total) return <PrimaryAction label="New landing" onClick={onNew} />;
  return (
    <Tooltip content="You used every generation of today. A new day starts at 00:00 UTC.">
      {(trigger) => (
        <span {...trigger} tabIndex={0}>
          <PrimaryAction label="New landing" disabled />
        </span>
      )}
    </Tooltip>
  );
}

/** The link dialog of "Use in a link": a new landing link that shows this landing. */
function UseInLink({ card, onClose }: { card: LandingCard; onClose: () => void }): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const options = usePoll((signal) => client.get<LinkOptions>(scope.path('/links/options'), undefined, signal), null, { key: scope.path('') });
  if (options.data === undefined) return null;
  return <LinkDialog options={options.data} landing={card} onClose={onClose} onDone={onClose} />;
}

interface Filter {
  owner: string;
  q: string;
  pill: string;
  template: string;
}

function Filters({ value, onChange, status, templates }: { value: Filter; onChange: (f: Filter) => void; status: BuilderStatusView | undefined; templates: readonly string[] }): ReactNode {
  const set = (patch: Partial<Filter>): void => onChange({ ...value, ...patch });
  return (
    <div className="lw-partners-pick" role="group" aria-label="Filters">
      {status?.reason !== 'llm' ? <FilterChips label="Scope" options={SCOPES} value={value.owner} onChange={(owner) => set({ owner })} /> : null}
      <Input label="Search" placeholder="Item or landing id" value={value.q} onChange={(e) => set({ q: e.currentTarget.value })} />
      <Select label="Status" options={STATES} value={value.pill} onChange={(e) => set({ pill: e.target.value })} />
      <Select label="Template" options={[{ value: '', label: 'Any template' }, ...templates.map((t) => ({ value: t, label: templateLabel(status, t) }))]} value={value.template} onChange={(e) => set({ template: e.target.value })} />
    </div>
  );
}

/** The Landings panel, for the partner console and the Landings tab of the operator. */
export function LandingsPanel({ level = 1 }: { level?: 1 | 2 }): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const status = useBuilderStatus();
  const write = useLandingWrite();
  const [filter, setFilter] = useState<Filter>({ owner: '', q: '', pill: '', template: '' });
  const query = Object.fromEntries(Object.entries(filter).filter(([, v]) => v.trim() !== ''));
  const list = usePoll((signal) => client.get<LandingList>(scope.path('/landings'), query, signal), 60_000, { key: `${scope.path('')}:${JSON.stringify(query)}` });
  const [open, setOpen] = useState<string | null>(null);
  const [building, setBuilding] = useState<{ id: string | null; title: string } | null>(null);
  const [using, setUsing] = useState<LandingCard | null>(null);
  const s = status.data;
  const canBuild = s?.on === true && write && scope.hasFeature('landing-builder');
  const refresh = (): void => {
    list.refresh();
    status.refresh();
  };
  if (building !== null && s !== undefined) {
    return (
      <LandingBuilder
        status={s}
        buildId={building.id}
        title={building.title}
        onClose={() => {
          setBuilding(null);
          refresh();
        }}
      />
    );
  }
  const templates = [...new Set([...(s?.templates.map((t) => t.name) ?? []), ...(list.data?.rows.map((r) => r.template) ?? [])])];
  return (
    <>
      <PanelHead level={level} title="Landings" status={canBuild && s !== undefined ? <GenerationsPill status={s} /> : null} actions={canBuild && s !== undefined ? <NewLanding status={s} onNew={() => setBuilding({ id: null, title: '' })} /> : null} />
      <Filters value={filter} onChange={setFilter} status={s} templates={templates} />
      {list.error !== null ? <Alert tone="error" action={<Button variant="ghost" size="sm" onClick={list.refresh}>Retry</Button>}>The landings did not load.</Alert> : null}
      {list.data === undefined && list.error === null ? <ListSkeleton rows={4} /> : null}
      {list.data !== undefined && list.data.rows.length === 0 ? (
        <EmptyPanel
          icon="layout-template"
          title="No landings here"
          description={canBuild ? 'Make one with New landing, or pick a public one.' : 'Public landings show here once an operator approves them.'}
          {...(canBuild && s !== undefined && s.generations !== null && s.generations.used < s.generations.total ? { action: { label: 'New landing', onClick: () => setBuilding({ id: null, title: '' }) } } : {})}
        />
      ) : null}
      <ul className="lw-partners-landings" aria-label="Landings">
        {(list.data?.rows ?? []).map((c) => (
          <Card key={c.id} card={c} status={s} onOpen={() => setOpen(c.id)} />
        ))}
      </ul>
      {open !== null ? (
        <LandingSheet
          id={open}
          status={s}
          onClose={() => setOpen(null)}
          onChanged={refresh}
          onBuild={(id, title) => {
            setOpen(null);
            setBuilding({ id, title });
          }}
          onUse={(card) => {
            setOpen(null);
            setUsing(card);
          }}
        />
      ) : null}
      {using !== null ? <UseInLink card={using} onClose={() => setUsing(null)} /> : null}
    </>
  );
}

export default function PartnerLandings(): ReactNode {
  return <LandingsPanel />;
}
