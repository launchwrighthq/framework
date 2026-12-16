/** @jsxImportSource react */
// The shared reads and words of the landing pages: the gallery, the builder state, the build of
// one generation, the pill of a card and the refusals of the landing routes.
import { ConsoleApiError, type Poll, useConsole, usePoll } from '@launchwrighthq/console/react';
import { Badge, type BadgeTone, InfoTooltip } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import type { BuilderStep, BuildFaceWords, BuildProposals, BuildSelection, BuildVariant } from '../../schema.mts';
import type { LandingCard, LandingPill } from '../../services/landings-gallery.mts';
import { usePartnerScope } from './scope.tsx';

export type { LandingCard, LandingPill };

/** A preview link of one variant of one generation. Null url: the app has no web origin. */
export interface LandingPreview {
  generation: number;
  variant: string;
  url: string | null;
  expiresAt: string;
}

export interface LandingList {
  rows: LandingCard[];
  max: number;
  canBuild: boolean;
}

/** The answer of `GET /landings/builder`. */
export interface BuilderStatusView {
  on: boolean;
  reason: 'llm' | 'switch' | 'landings' | null;
  generations: { used: number; total: number; resetsAt: string } | null;
  runsPerGeneration: number;
  locales: string[];
  templates: Array<{ name: string; label: string; steps: BuilderStep[] }>;
}

export interface BuildRunView {
  id: string;
  kind: string;
  face: string | null;
  locales: string[];
  status: string;
  error: string | null;
  errorDetail: string | null;
  progress: Record<string, string>;
  costMicros: number;
  usesRun: boolean;
  createdAt: string;
}

/** The answer of `GET /landings/builds/:id`. */
export interface BuildView {
  id: string;
  landingId: string;
  generation: number;
  subject: { kind: string; key: string };
  template: string;
  step: BuilderStep;
  state: 'draft' | 'published';
  steps: BuilderStep[];
  proposals: BuildProposals | null;
  selection: BuildSelection | null;
  words: Record<string, BuildFaceWords>;
  variants: BuildVariant[];
  visibility: string | null;
  runs: BuildRunView[];
  files: Array<{ id: string; moment: string; role: string; locale: string; key: string; contentType: string }>;
  runsUsed: number;
  runsCap: number;
  gaps: string[];
  createdAt: string;
}

export interface BuildRow {
  id: string;
  landingId: string;
  generation: number;
  subject: { kind: string; key: string };
  template: string;
  step: string;
  state: string;
  createdAt: string;
}

export const LANDING_REFUSALS: Record<string, string> = {
  'partners.landing.in_use': 'Live links show this landing. Move them to another landing first.',
  'partners.landing.retired': 'This landing is retired.',
  'partners.landing.empty': 'This landing has no page yet.',
  'partners.landing.not_live': 'Only a live landing can be public.',
  'partners.builder.off': 'The landing builder is off. Pick a landing from the gallery.',
  'partners.builder.generation_cap': 'You used every generation of today. A new day starts at 00:00 UTC.',
  'partners.builder.generation_open': 'This generation has a build already.',
  'partners.builder.run_cap': 'This generation has used all its runs.',
  'partners.builder.run_live': 'A run of this build is still working.',
  'partners.builder.not_ready': 'The build is not ready to publish.',
  'partners.builder.wrong_step': 'This step is not complete yet.',
  'partners.placement.weights': 'The weights must add up to 100%.',
  'partners.placement.variants': 'A landing link shows 1 to 4 variants.',
  'partners.placement.variant': 'The landing has no live variant of that name.',
  'partners.placement.subject': 'Every variant of a link shows one item.',
  'partners.placement.same_door': 'The two buttons cannot open the same place.',
  'partners.placement.offer_delay': 'The offer rises after 0 to 600 seconds.',
  'partners.placement.language': 'The language is a locale such as en or pt-BR.',
};

/** The sentence of a refused write, for a line under a field. */
export const refusalText = (err: Error | null, refusals: Record<string, string> = LANDING_REFUSALS): string | null =>
  err === null ? null : err instanceof ConsoleApiError ? (refusals[err.code] ?? err.message) : err.message;

const PILLS: Record<LandingPill, { label: string; tone: BadgeTone }> = {
  draft: { label: 'Draft', tone: 'neutral' },
  review: { label: 'In review', tone: 'warning' },
  live: { label: 'Live', tone: 'success' },
  public: { label: 'Public', tone: 'primary' },
  rejected: { label: 'Rejected', tone: 'error' },
  retired: { label: 'Retired', tone: 'neutral' },
};

/** The state pill of a card. A live landing of the partner with a newer generation in work says so. */
export function LandingPillBadge({ card }: { card: LandingCard }): ReactNode {
  const p = PILLS[card.pill];
  const editing = card.owner === 'own' && card.liveGeneration !== null && card.generation !== card.liveGeneration && card.pill !== 'review';
  return <Badge tone={p.tone}>{editing ? `${p.label}, editing` : p.label}</Badge>;
}

/** The line under a card: what the partner does next, or what the landing holds. */
export function cardLine(card: LandingCard, templateLabel: string): string {
  if (card.pill === 'draft') return `Generation ${card.generation} in draft`;
  if (card.pill === 'review') return card.askedFor === 'public' ? 'Asked to be public' : `Generation ${card.generation} in review`;
  if (card.pill === 'rejected') return card.reason ?? 'Rejected';
  if (card.owner === 'own' && card.liveGeneration !== null && card.generation !== card.liveGeneration) return `Generation ${card.generation} in draft`;
  return `${templateLabel}, ${card.variants.length} ${card.variants.length === 1 ? 'variant' : 'variants'}`;
}

export const templateLabel = (status: BuilderStatusView | undefined, name: string): string => status?.templates.find((t) => t.name === name)?.label ?? name.charAt(0).toUpperCase() + name.slice(1);

/** The state of the builder for the partner. */
export function useBuilderStatus(): Poll<BuilderStatusView> {
  const { client } = useConsole();
  const scope = usePartnerScope();
  return usePoll((signal) => client.get<BuilderStatusView>(scope.path('/landings/builder'), undefined, signal), 60_000, { key: scope.path('') });
}

/** The generations pill: "3/5 today", with the time of the reset in its tooltip. */
export function QuotaPill({ label, used, total, hint }: { label: string; used: number; total: number; hint: string }): ReactNode {
  return (
    <span className="lw-partners-quota" aria-label={`${label}: ${used} of ${total}`}>
      {`${label} ${used}/${total}`}
      <InfoTooltip label={`About ${label.toLowerCase()}`} text={hint} />
    </span>
  );
}

/** The pill of the generations of today, with the reset time. */
export function GenerationsPill({ status }: { status: BuilderStatusView }): ReactNode {
  const g = status.generations;
  if (g === null) return null;
  return <QuotaPill label="Generations today" used={g.used} total={g.total} hint={`A new landing or a new generation takes one. ${g.total - g.used} left; the count resets at 00:00 UTC.`} />;
}
