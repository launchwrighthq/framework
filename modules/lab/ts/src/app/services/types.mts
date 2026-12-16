// The JSON that the Lab server sends to the app. The app imports types only from the module
// services, because their runtime code needs Node.
import type { AnswerInput, AnswerKind, AnswerRecord } from '../../services/answer.mts';
import type { KitApp } from '../../services/kit-protocol.mts';
import type { ExperimentType, LabMeta, Status } from '../../services/meta.mts';
import type { RunRecord } from '../../services/run.mts';

export type { AnswerInput, AnswerKind, AnswerRecord, ExperimentType, LabMeta, RunRecord, Status };

export interface VariantInfo {
  id: string;
  name: string;
  caption?: string | undefined;
}

export interface ExperimentSummary {
  slug: string;
  title: string;
  /** Null when `meta.json` is broken: `fault` then names why. */
  type: ExperimentType | null;
  status: Status | null;
  question: string;
  variants: VariantInfo[];
  picked?: string[];
  note?: string;
  reason?: string;
  ref?: string;
  spec?: string;
  follows?: string;
  ask?: LabMeta['ask'];
  custom?: LabMeta['custom'];
  extend?: LabMeta['extend'];
  answers: number;
  spentUsd: number | null;
  lastChange: string | null;
  fault?: string;
}

/** The answer of `GET /lab/api/kit`: the apps that render stories and the frame switcher values. */
export interface KitInfo {
  apps: KitApp[];
  devices: LabDeviceInfo[];
  platforms: string[];
  locales: string[];
}

export interface LabDeviceInfo {
  name: string;
  width: number;
  height: number;
  scale: number;
}

export interface RunSummary {
  id: string;
  finished: boolean;
  startedAt: string;
  totalUsd: number;
}

/** An experiment whose `meta.json` parses. */
export type ReadyExperiment = ExperimentSummary & { type: ExperimentType; status: Status };

/** What `GET /lab/api/experiments/:slug` sends. */
export interface LoadedDetail extends Omit<ExperimentDetail, 'experiment' | 'meta'> {
  experiment: ExperimentSummary;
  meta: LabMeta | null;
}

/** An experiment that the views can show. */
export interface ExperimentDetail {
  experiment: ReadyExperiment;
  meta: LabMeta;
  runs: RunSummary[];
  shots: string[];
  devices: LabDeviceInfo[];
  platforms: string[];
  locales: string[];
  extendUrl?: string;
  customUrl?: string;
}

export interface CaseOutput {
  output?: unknown;
  score?: number | null;
  passed?: boolean | null;
  why?: string | null;
  latencyMs?: number;
  usd?: number | null;
  /** Why the variant gave no output for the case. */
  error?: string;
}

export interface RunCase {
  id: string;
  input: unknown;
  expected?: unknown;
  outputs: Record<string, CaseOutput>;
}

export interface RunDetail {
  run: RunRecord;
  cases?: RunCase[];
  /** The first rows of each data variant, by variant id. */
  rows?: Record<string, unknown[]>;
}

export type MediaKind = 'audio' | 'video' | 'image' | 'text';

export interface ReviewSide {
  side: string;
  url: string;
  media: MediaKind;
}

export interface ReviewItem {
  id: string;
  sides: ReviewSide[];
}

export interface VariantResult {
  count?: number;
  share?: number;
  low?: number;
  high?: number;
  winRate?: number;
  mean?: number;
}

export interface PairResult {
  a: string;
  b: string;
  /** The win rate of `b` minus the win rate of `a`. */
  value: number;
  low: number;
  high: number;
}

export interface AnswerResults {
  perVariant: Record<string, VariantResult>;
  /** Kind `label`: the share of each label. */
  perLabel?: Record<string, VariantResult>;
  pairs?: PairResult[];
  people: number;
}

export interface AnswersResponse {
  kind: AnswerKind;
  blind: boolean;
  complete: boolean;
  mine: AnswerRecord[];
  results: AnswerResults | null;
  /** The items whose answer of this person opened again, because a judged file changed. */
  reopened: string[];
}

/** An answer as a page sends it. The app or the SDK adds the person. */
export type AnswerDraft = WithoutPerson<AnswerInput>;
type WithoutPerson<T> = T extends unknown ? Omit<T, 'person'> : never;

export function isReady(d: LoadedDetail): d is ExperimentDetail {
  return d.meta !== null && d.experiment.type !== null && d.experiment.status !== null && d.experiment.fault === undefined;
}
