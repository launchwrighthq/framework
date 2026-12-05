// The page SDK at `/lab/sdk.js`: `window.lab` for a custom page. It uses the route and the schema
// of the answer kit. The page finds its experiment and the session token in its query
// (`lab-slug`, `lab-token`), else in its path and the Lab app page that frames it.
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';
import { createLabApi, type FetchLike } from './api.mts';
import { readPerson } from './person.mts';
import { readLabToken } from './token.mts';
import type { AnswerDraft, AnswerRecord, AnswersResponse, LoadedDetail } from './types.mts';

export interface LabSdk {
  /** Sends one answer. The person defaults to the name that the Lab app keeps. */
  answer(input: AnswerDraft & { person?: string }): Promise<AnswerRecord>;
  results(): Promise<AnswersResponse>;
  experiment(): Promise<LoadedDetail>;
}

const PATH_RES = [/^\/lab\/files\/lab\/([a-z0-9-]+)\//, /^\/lab\/cell\/([a-z0-9-]+)\//, /^\/lab\/([a-z0-9-]+)\//];

function slugOf(path: string): string | null {
  for (const re of PATH_RES) {
    const slug = re.exec(path)?.[1];
    if (slug && !['api', 'files', 'cell'].includes(slug)) return slug;
  }
  return null;
}

/** The window of the Lab app that frames the page, when it is on the same origin. */
function framing(win: Window): Window | null {
  if (win.parent === win) return null;
  try {
    win.parent.document.querySelector('meta');
    return win.parent;
  } catch (err) {
    if (err instanceof DOMException) return null;
    throw err;
  }
}

export function sdkTarget(win: Window): { slug: string; token: string } {
  const query = new URLSearchParams(win.location.search);
  const parent = framing(win);
  const slug = query.get('lab-slug') ?? slugOf(win.location.pathname) ?? (parent ? slugOf(parent.location.pathname) : null);
  if (!slug) throw new LaunchwrightError('lab.sdk.slug', `The page ${win.location.pathname} names no experiment. Serve it under /lab/files/lab/<slug>/ or add ?lab-slug=<slug>.`);
  const token = query.get('lab-token') ?? (parent ? readLabToken(parent.document) : '') ?? '';
  return { slug, token: token || readLabToken(win.document) };
}

export function createLabSdk(win: Window, fetch: FetchLike): LabSdk {
  const target = (): { slug: string; api: ReturnType<typeof createLabApi> } => {
    const t = sdkTarget(win);
    return { slug: t.slug, api: createLabApi({ fetch, token: t.token }) };
  };
  const person = (given?: string): string => {
    const name = given ?? readPerson(win);
    if (!name) throw new LaunchwrightError('lab.sdk.person', 'No person name. Type it once in the Lab app, or pass person to lab.answer().');
    return name;
  };
  return {
    answer: async (input) => {
      const { slug, api } = target();
      return api.answer(slug, { ...input, person: person(input.person) } as Parameters<typeof api.answer>[1]);
    },
    results: async () => {
      const { slug, api } = target();
      return api.answers(slug, person());
    },
    experiment: async () => {
      const { slug, api } = target();
      return api.experiment(slug);
    },
  };
}

/** Puts the SDK on `window.lab`. */
export function installLabSdk(win: Window): LabSdk {
  const sdk = createLabSdk(win, (url, init) => win.fetch(url, init));
  (win as Window & { lab?: LabSdk }).lab = sdk;
  return sdk;
}

if (typeof window !== 'undefined' && !('lab' in window)) installLabSdk(window);
