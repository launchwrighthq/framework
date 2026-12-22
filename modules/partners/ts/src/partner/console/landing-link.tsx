/** @jsxImportSource react */
// The landing part of a landing link: the fields of the link dialog (the landing, its variants and
// weights, the language, the doors and the offer delay), the domain choice of every link, and the
// landing section of the link page with the page funnel per variant.
import { type ConsoleRange, RangeSelect, useConsole, usePoll } from '@launchwrighthq/console/react';
import { Alert, Button, Card, CopyButton, EmptyState, Input, ListSkeleton, Select, ToggleGroup } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { count, FIRST_RANGE, PARTNER_RANGES, partnerRange, shows } from './figures.tsx';
import type { LandingCard } from './landing-data.tsx';
import { usePartnerScope } from './scope.tsx';
import { FieldGroup } from './field-group.tsx';

export type Door = 'web' | 'pwa' | 'telegram';

/** The answer of `GET /links/:id/landing`. */
export interface PlacementView {
  slug: string;
  address: string | null;
  door: Door;
  secondaryDoor: Door | null;
  opensIn: 'same' | 'new';
  offerDelayS: number;
  offerHours: number | null;
  language: string | null;
  status: 'live' | 'paused';
  variants: Array<{ landingId: string; variant: string; weight: number }>;
}

/** The landing fields of the link dialog. One landing; up to four of its variants. */
export interface PlacementDraft {
  landingId: string;
  variants: Array<{ variant: string; weight: number }>;
  door: Door;
  secondaryDoor: Door | null;
  opensIn: 'same' | 'new';
  offerDelayS: number;
  offerHours: number | null;
  language: string;
}

const DOORS: Array<{ value: Door; label: string }> = [
  { value: 'web', label: 'Web' },
  { value: 'pwa', label: 'Installed app' },
  { value: 'telegram', label: 'Telegram' },
];
const VARIANTS_MAX = 4;

/** A new draft of a landing: its first live variant at 100 %. */
export function draftOfLanding(card: LandingCard | undefined): PlacementDraft {
  return { landingId: card?.id ?? '', variants: card?.variants[0] === undefined ? [] : [{ variant: card.variants[0], weight: 100 }], door: 'web', secondaryDoor: null, opensIn: 'same', offerDelayS: 8, offerHours: 24, language: '' };
}

export function draftOfPlacement(p: PlacementView): PlacementDraft {
  return {
    landingId: p.variants[0]?.landingId ?? '',
    variants: p.variants.map((v) => ({ variant: v.variant, weight: v.weight })),
    door: p.door,
    secondaryDoor: p.secondaryDoor,
    opensIn: p.opensIn,
    offerDelayS: p.offerDelayS,
    offerHours: p.offerHours,
    language: p.language ?? '',
  };
}

/** The body of `PUT /links/:id/landing`. */
export const placementBody = (d: PlacementDraft) => ({
  door: d.door,
  secondaryDoor: d.secondaryDoor,
  opensIn: d.opensIn,
  offerDelayS: d.offerDelayS,
  offerHours: d.offerHours,
  language: d.language.trim() === '' ? null : d.language.trim(),
  variants: d.variants.map((v) => ({ landingId: d.landingId, variant: v.variant, weight: v.weight })),
});

/** What keeps the draft from a save, or null. */
export function placementProblem(d: PlacementDraft): string | null {
  if (d.landingId === '') return 'Pick a landing.';
  if (d.variants.length === 0) return 'Pick one variant at least.';
  const sum = d.variants.reduce((n, v) => n + v.weight, 0);
  return sum === 100 ? null : `The weights add up to ${sum}%. Make them 100%.`;
}

/** The placement of a saved landing link, or null for a link without one. */
export function usePlacement(linkId: string | undefined) {
  const { client } = useConsole();
  const scope = usePartnerScope();
  return usePoll((signal) => client.get<{ placement: PlacementView | null }>(scope.path(`/links/${linkId ?? ''}/landing`), undefined, signal), null, { key: linkId, skip: linkId === undefined });
}

function VariantRows({ draft, card, set }: { draft: PlacementDraft; card: LandingCard | undefined; set: (patch: Partial<PlacementDraft>) => void }): ReactNode {
  const live = card?.variants ?? [];
  const free = live.find((v) => !draft.variants.some((x) => x.variant === v));
  const change = (i: number, patch: Partial<PlacementDraft['variants'][number]>): void => set({ variants: draft.variants.map((v, at) => (at === i ? { ...v, ...patch } : v)) });
  return (
    <FieldGroup className="lw-partners-fieldset" label="Variants">
      {draft.variants.map((v, i) => (
        <div className="lw-partners-param" key={i}>
          <Select label={`Variant ${i + 1}`} options={live.map((x) => ({ value: x, label: `Variant ${x.toUpperCase()}` }))} value={v.variant} onChange={(e) => change(i, { variant: e.target.value })} />
          <Input label={`Weight of variant ${i + 1}, %`} type="number" min={1} max={100} value={v.weight} onChange={(e) => change(i, { weight: Number(e.currentTarget.value) })} />
          {draft.variants.length > 1 ? (
            <Button variant="ghost" size="sm" onClick={() => set({ variants: draft.variants.filter((_, at) => at !== i) })}>
              Remove
            </Button>
          ) : null}
        </div>
      ))}
      {free !== undefined && draft.variants.length < VARIANTS_MAX ? (
        <Button variant="ghost" size="sm" onClick={() => set({ variants: [...draft.variants, { variant: free, weight: 0 }] })}>
          Add variant
        </Button>
      ) : null}
      <small className="lw-partners-muted">The same visitor always sees the same variant.</small>
    </FieldGroup>
  );
}

export interface LandingFieldsProps {
  draft: PlacementDraft;
  onChange: (d: PlacementDraft) => void;
  /** The landings that a link may show: live ones of the partner and public ones. */
  landings: readonly LandingCard[];
  placement: PlacementView | null;
}

/** The landing fields of the link dialog. */
export function LandingFields({ draft, onChange, landings, placement }: LandingFieldsProps): ReactNode {
  const set = (patch: Partial<PlacementDraft>): void => onChange({ ...draft, ...patch });
  const card = landings.find((l) => l.id === draft.landingId);
  const problem = placementProblem(draft);
  const pick = (id: string): void => onChange({ ...draftOfLanding(landings.find((l) => l.id === id)), door: draft.door, secondaryDoor: draft.secondaryDoor, opensIn: draft.opensIn, offerDelayS: draft.offerDelayS, offerHours: draft.offerHours, language: draft.language });
  return (
    <div className="lw-partners-fieldset">
      <Select
        label="Landing"
        placeholder="Pick a landing"
        options={landings.map((l) => ({ value: l.id, label: `${l.subject.title}, ${l.owner === 'own' ? 'yours' : 'public'}, generation ${l.liveGeneration ?? l.generation}` }))}
        value={draft.landingId}
        onChange={(e) => pick(e.target.value)}
      />
      <VariantRows draft={draft} card={card} set={set} />
      {problem !== null && draft.landingId !== '' ? (
        <p className="lw-console-form-error" role="alert">
          {problem}
        </p>
      ) : null}
      <Input label="Language" hint="Empty follows the visitor's browser. Or a locale such as en or pt-BR." value={draft.language} onChange={(e) => set({ language: e.currentTarget.value })} />
      {placement?.address != null ? (
        <span className="lw-partners-address">
          <code className="lw-partners-mono">{placement.address}</code>
          <CopyButton text={placement.address} label="Copy address" />
        </span>
      ) : null}
      <ToggleGroup label="Button opens" items={DOORS} value={draft.door} onChange={(door) => set({ door: door as Door, secondaryDoor: draft.secondaryDoor === door ? null : draft.secondaryDoor })} />
      <Select
        label="Second button"
        options={[{ value: '', label: 'No second button' }, ...DOORS.filter((d) => d.value !== draft.door).map((d) => ({ value: d.value, label: `Open in ${d.label}` }))]}
        value={draft.secondaryDoor ?? ''}
        onChange={(e) => set({ secondaryDoor: e.target.value === '' ? null : (e.target.value as Door) })}
      />
      <ToggleGroup label="Web buttons open" items={[{ value: 'same', label: 'Same tab' }, { value: 'new', label: 'New tab' }]} value={draft.opensIn} onChange={(v) => set({ opensIn: v as 'same' | 'new' })} />
      <Input label="Show the offer after, seconds" hint="Seconds on the page, from 0 to 600." type="number" min={0} max={600} value={draft.offerDelayS} onChange={(e) => set({ offerDelayS: Number(e.currentTarget.value) })} />
      <Input label="Hold a claimed offer, hours" hint="Empty: no end." type="number" min={1} max={720} value={draft.offerHours ?? ''} onChange={(e) => set({ offerHours: e.currentTarget.value === '' ? null : Number(e.currentTarget.value) })} />
    </div>
  );
}

export interface DomainOption {
  id: string;
  hostname: string;
  owner: 'ours' | 'yours';
  live: boolean;
}

/** `brand`: the address of the app; `auto`: the least used domain of ours; else a domain id. Empty keeps the domain of a saved link. */
export function DomainPick({ value, options, onChange }: { value: string; options: readonly DomainOption[]; onChange: (v: string) => void }): ReactNode {
  const label = (d: DomainOption): string => (d.live ? d.hostname : `${d.hostname}, waiting`);
  const choices = [
    ...(value === '' ? [{ value: '', label: 'Keep the current domain' }] : []),
    { value: 'brand', label: 'Brand (the address of the app)' },
    { value: 'auto', label: 'Automatic (one of ours)' },
    ...options.map((d) => ({ value: d.id, label: `${label(d)}${d.owner === 'yours' ? ', yours' : ''}`, disabled: !d.live })),
  ];
  return (
    <>
      <Select label="Domain" options={choices} value={value} onChange={(e) => onChange(e.target.value)} />
      <small className="lw-partners-muted">A waiting domain can be picked once it is live.</small>
    </>
  );
}

/** The value of the domain field of a link write. */
export const domainValue = (v: string): string | null => (v === 'brand' ? null : v);

const STEPS: Array<{ kind: string; label: string }> = [
  { kind: 'cta', label: 'Tapped' },
  { kind: 'tg', label: 'Opened Telegram' },
  { kind: 'install', label: 'Installed' },
  { kind: 'play', label: 'Played a clip' },
  { kind: 'offer_claimed', label: 'Offer claimed' },
];

interface FunnelRow {
  landingId: string;
  variant: string;
  steps: Record<string, number>;
  registered: number;
  /** Absent while the viewer may not see payments. */
  paid?: number;
}

const share = (n: number, of: number): string => (of === 0 ? '-' : `${Math.round((n / of) * 100)}% of views`);

/** The landing section of the link page: the page funnel over its own range, then a row per variant. */
export function LandingSection({ linkId }: { linkId: string }): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const [range, setRange] = useState<ConsoleRange>(FIRST_RANGE);
  const funnel = usePoll((signal) => client.get<{ rows: FunnelRow[] }>(scope.path(`/links/${linkId}/landing/funnel`), { range }, signal), 60_000, { key: `${linkId}:${range}` });
  const placement = usePlacement(linkId);
  const rows = funnel.data?.rows ?? [];
  const sum = (kind: string): number => rows.reduce((n, r) => n + (r.steps[kind] ?? 0), 0);
  const views = sum('view');
  const paid = shows(rows, 'paid');
  const weight = (r: FunnelRow): string => {
    const w = placement.data?.placement?.variants.find((v) => v.landingId === r.landingId && v.variant === r.variant)?.weight;
    return w === undefined ? 'Off' : `${w}%`;
  };
  const body =
    funnel.error !== null ? (
      <Alert tone="error">The landing figures did not load.</Alert>
    ) : funnel.data === undefined ? (
      <ListSkeleton rows={3} />
    ) : rows.length === 0 ? (
      <EmptyState title="No visitors in this range" />
    ) : (
      <>
        <ol className="lw-partners-tiles" aria-label="Landing funnel">
          <li className="lw-partners-tile">
            <span className="lw-partners-tile-label">Views</span>
            <span className="lw-partners-tile-value">{count(views)}</span>
          </li>
          {STEPS.map((s) => (
            <li className="lw-partners-tile" key={s.kind}>
              <span className="lw-partners-tile-label">{s.label}</span>
              <span className="lw-partners-tile-value">{count(sum(s.kind))}</span>
              <small>{share(sum(s.kind), views)}</small>
            </li>
          ))}
        </ol>
        <table className="lw-partners-table" aria-label="Variants">
          <thead>
            <tr>
              <th>Variant</th>
              <th className="lw-partners-num">Weight</th>
              <th className="lw-partners-num">Views</th>
              <th className="lw-partners-num">Tapped</th>
              <th className="lw-partners-num">Registered</th>
              {paid ? <th className="lw-partners-num">Paid</th> : null}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.landingId}:${r.variant}`}>
                <td>{`Variant ${r.variant.toUpperCase()}`}</td>
                <td className="lw-partners-num">{weight(r)}</td>
                <td className="lw-partners-num">{count(r.steps.view ?? 0)}</td>
                <td className="lw-partners-num">{count(r.steps.cta ?? 0)}</td>
                <td className="lw-partners-num">{count(r.registered)}</td>
                {paid ? <td className="lw-partners-num">{count(r.paid ?? 0)}</td> : null}
              </tr>
            ))}
          </tbody>
        </table>
      </>
    );
  return (
    <Card title="Landing" refreshing={funnel.loading && funnel.data !== undefined} actions={<RangeSelect variant="ghost" label="Range of Landing" ranges={PARTNER_RANGES} value={range} onChange={(r) => setRange(partnerRange(r))} />}>
      {body}
    </Card>
  );
}
