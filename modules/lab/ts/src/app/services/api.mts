// The client of the Lab server routes under `/lab/api/`. A write sends the session token of
// `lw lab open` in the `x-lab-token` header.
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';
import type { AnswerInput, AnswerRecord, AnswersResponse, ExperimentSummary, KitInfo, LoadedDetail, ReviewItem, RunDetail } from './types.mts';

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface LabApi {
  experiments(): Promise<ExperimentSummary[]>;
  experiment(slug: string): Promise<LoadedDetail>;
  run(slug: string, id: string): Promise<RunDetail>;
  items(slug: string, person: string): Promise<ReviewItem[]>;
  answers(slug: string, person: string): Promise<AnswersResponse>;
  answer(slug: string, input: AnswerInput): Promise<AnswerRecord>;
  pick(slug: string, variants: string[], note?: string): Promise<ExperimentSummary>;
  drop(slug: string, reason: string): Promise<ExperimentSummary>;
  /** The apps of the Kit section. The first call starts their frame servers. */
  kit(): Promise<KitInfo>;
}

/** A failed call: the HTTP status and the message of the server. */
export class LabApiError extends LaunchwrightError {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super('lab.api.failed', message, { context: { status } });
  }
}

export interface LabApiOptions {
  fetch: FetchLike;
  token: string;
  /** Default `/lab/api`. */
  base?: string;
}

async function failureOf(res: Response, what: string): Promise<LabApiError> {
  const text = await res.text();
  let message = text;
  try {
    const body = JSON.parse(text) as { error?: string | { message?: string }; message?: string };
    const error = typeof body.error === 'string' ? body.error : body.error?.message;
    message = error ?? body.message ?? text;
  } catch (err) {
    if (!(err instanceof SyntaxError)) throw err;
  }
  return new LabApiError(res.status, `${what} failed with HTTP ${res.status}: ${message || res.statusText}`);
}

export function createLabApi(options: LabApiOptions): LabApi {
  const base = options.base ?? '/lab/api';
  const slugPath = (slug: string): string => `${base}/experiments/${encodeURIComponent(slug)}`;

  const get = async <T,>(url: string): Promise<T> => {
    const res = await options.fetch(url, { headers: { accept: 'application/json' } });
    if (!res.ok) throw await failureOf(res, `GET ${url}`);
    return (await res.json()) as T;
  };
  const post = async <T,>(url: string, body: unknown): Promise<T> => {
    const res = await options.fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-lab-token': options.token },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw await failureOf(res, `POST ${url}`);
    return (await res.json()) as T;
  };
  const person = (name: string): string => `person=${encodeURIComponent(name)}`;

  return {
    experiments: async () => (await get<{ experiments: ExperimentSummary[] }>(`${base}/experiments`)).experiments,
    experiment: (slug) => get<LoadedDetail>(slugPath(slug)),
    run: (slug, id) => get<RunDetail>(`${slugPath(slug)}/runs/${encodeURIComponent(id)}`),
    items: async (slug, name) => (await get<{ items: ReviewItem[] }>(`${slugPath(slug)}/items?${person(name)}`)).items,
    answers: (slug, name) => get<AnswersResponse>(`${slugPath(slug)}/answers?${person(name)}`),
    answer: async (slug, input) => (await post<{ answer: AnswerRecord }>(`${slugPath(slug)}/answers`, input)).answer,
    pick: async (slug, variants, note) =>
      (await post<{ experiment: ExperimentSummary }>(`${slugPath(slug)}/pick`, note ? { variants, note } : { variants })).experiment,
    drop: async (slug, reason) => (await post<{ experiment: ExperimentSummary }>(`${slugPath(slug)}/drop`, { reason })).experiment,
    kit: () => get<KitInfo>(`${base}/kit`),
  };
}
