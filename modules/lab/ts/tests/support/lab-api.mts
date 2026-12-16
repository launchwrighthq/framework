// A LabApi in memory for the app tests: it answers from fixed data and records each call.
import type { LabApi } from '../../src/app/services/api.mts';
import { type ExperimentDetail, isReady } from '../../src/app/services/types.mts';
import type {
  AnswerInput,
  AnswerRecord,
  AnswersResponse,
  ExperimentSummary,
  KitInfo,
  LoadedDetail,
  ReviewItem,
  RunDetail,
} from '../../src/app/services/types.mts';

export function makeSummary(overrides: Partial<ExperimentSummary> = {}): ExperimentSummary {
  return {
    slug: 'pricing',
    title: 'Pricing plans',
    type: 'ui',
    status: 'open',
    question: 'Which plan layout sells the monthly plan?',
    variants: [
      { id: 'current', name: 'Current', caption: 'Three plans in one radio list.' },
      { id: 'a', name: 'Cards' },
    ],
    answers: 0,
    spentUsd: null,
    lastChange: '2026-11-20T10:00:00Z',
    ...overrides,
  };
}

export function makeDetail(summary: Partial<ExperimentSummary> = {}, overrides: Partial<LoadedDetail> = {}): LoadedDetail {
  const experiment = makeSummary(summary);
  const meta: Record<string, unknown> = { ...experiment };
  for (const key of ['slug', 'answers', 'spentUsd', 'lastChange', 'fault']) delete meta[key];
  return {
    experiment,
    meta: meta as LoadedDetail['meta'],
    runs: [],
    shots: [],
    devices: [
      { name: 'phone', width: 390, height: 844, scale: 3 },
      { name: 'tablet', width: 820, height: 1180, scale: 2 },
      { name: 'desktop', width: 1440, height: 900, scale: 1 },
    ],
    platforms: ['web', 'telegram', 'pwa'],
    locales: ['en'],
    ...overrides,
  };
}

/** A detail that the views can show. */
export function readyDetail(summary: Partial<ExperimentSummary> = {}, overrides: Partial<LoadedDetail> = {}): ExperimentDetail {
  const detail = makeDetail(summary, overrides);
  if (!isReady(detail)) throw new Error(`the detail of ${detail.experiment.slug} is not ready: ${JSON.stringify(detail.experiment)}`);
  return detail;
}

export interface FakeData {
  experiments?: ExperimentSummary[];
  details?: Record<string, LoadedDetail>;
  runs?: Record<string, RunDetail>;
  answers?: AnswersResponse;
  items?: ReviewItem[];
  kit?: KitInfo;
}

export interface FakeCall {
  method: keyof LabApi;
  args: unknown[];
}

export type FakeLabApi = LabApi & { calls: FakeCall[] };

export function fakeLabApi(data: FakeData): FakeLabApi {
  const calls: FakeCall[] = [];
  const record = (method: keyof LabApi, args: unknown[]): void => {
    calls.push({ method, args });
  };
  const detail = (slug: string): LoadedDetail => {
    const found = data.details?.[slug];
    if (!found) throw new Error(`no experiment ${slug}`);
    return found;
  };
  return {
    calls,
    experiments: async () => (record('experiments', []), data.experiments ?? []),
    experiment: async (slug) => (record('experiment', [slug]), detail(slug)),
    run: async (slug, id) => {
      record('run', [slug, id]);
      const run = data.runs?.[id];
      if (!run) throw new Error(`no run ${id}`);
      return run;
    },
    items: async (slug, person) => (record('items', [slug, person]), data.items ?? []),
    answers: async (slug, person) => {
      record('answers', [slug, person]);
      return data.answers ?? { kind: 'choice', blind: false, complete: false, mine: [], results: null, reopened: [] };
    },
    answer: async (slug, input: AnswerInput) => {
      record('answer', [slug, input]);
      return { ...input, at: '2026-11-25T10:00:00Z', files: {} } as AnswerRecord;
    },
    pick: async (slug, variants, note) => (record('pick', [slug, variants, note]), detail(slug).experiment),
    drop: async (slug, reason) => (record('drop', [slug, reason]), detail(slug).experiment),
    kit: async () => (record('kit', []), data.kit ?? { apps: [], devices: [], platforms: ['web'], locales: ['en'] }),
  };
}
