import type { ExampleAdapter, ExampleEntry, RecorderBrowser, RecorderPage, SeenResponse } from '../../src/index.mts';

export function makeExampleEntry(overrides: Partial<ExampleEntry> = {}): ExampleEntry {
  return {
    name: 'admin',
    title: 'Admin example',
    kind: 'console',
    app: 'apps/console',
    kit: 'react',
    frame: 'desktop',
    base: '/',
    server: { command: 'node serve.mts', readyPath: '/v1/console/me' },
    routes: [],
    apiPattern: '^/(v1|account|auth)/',
    fixtures: 'examples/admin/fixtures',
    ...overrides,
  };
}

/** A fake console adapter whose routes are `routes` and whose Vite config is empty. */
export function makeAdapter(routes: string[]): ExampleAdapter {
  return { kind: 'console', routes: async () => routes, viteConfig: async () => ({}) };
}

/** One response that a fake page sends: a JSON body unless `contentType` says otherwise. */
export interface FakeAnswer {
  method?: string;
  url: string;
  status?: number;
  contentType?: string;
  body?: string;
  /** The browser dropped the body before the recorder read it. */
  lost?: boolean;
}

export function seenResponse(answer: FakeAnswer): SeenResponse {
  return {
    method: answer.method ?? 'GET',
    url: answer.url,
    status: answer.status ?? 200,
    contentType: answer.contentType ?? 'application/json; charset=utf-8',
    text: async () => answer.body ?? '{}',
  };
}

/**
 * A browser whose page answers each visited URL with `answers[url]`, each next-page click with
 * `pages[url]`, and each sent write with `writes['<METHOD> <url>']`, else 404. A sent write also
 * reaches the response listeners, as a page fetch does in Chromium.
 */
export function fakeBrowser(
  answers: Record<string, FakeAnswer[]>,
  pages: Record<string, FakeAnswer[]> = {},
  writes: Record<string, FakeAnswer> = {},
): RecorderBrowser & { visits: string[]; sent: Array<{ method: string; url: string; body?: unknown }>; closed: boolean } {
  const state = { visits: [] as string[], sent: [] as Array<{ method: string; url: string; body?: unknown }>, closed: false };
  const listeners: Array<(r: SeenResponse) => void> = [];
  let current = '';
  let navigations = 0;
  /** The answer as Chromium gives it: its body comes later, and is gone after the next navigation. */
  const answerOf = (a: FakeAnswer): SeenResponse => {
    const from = navigations;
    const answer = seenResponse(a);
    return {
      ...answer,
      async text() {
        await new Promise((resolve) => setImmediate(resolve));
        if (a.lost === true || navigations !== from) throw new Error('No resource with given identifier found');
        return answer.text();
      },
    };
  };
  const page: RecorderPage = {
    onResponse: (listener) => listeners.push(listener),
    async visit(url) {
      current = url;
      navigations += 1;
      state.visits.push(url);
      for (const a of answers[url] ?? []) for (const l of listeners) l(answerOf(a));
    },
    async nextPage() {
      const next = pages[current];
      if (next === undefined) return false;
      state.visits.push(`${current} next`);
      for (const a of next) for (const l of listeners) l(answerOf(a));
      return true;
    },
    screenshot: async () => new TextEncoder().encode(`png of ${current}`),
    async send(request) {
      state.sent.push(request);
      const recorded = writes[`${request.method} ${request.url}`];
      const answer = seenResponse({ ...(recorded ?? { url: request.url, status: 404 }), method: request.method });
      for (const l of listeners) l(answer);
      return answer;
    },
  };
  return Object.assign(state, {
    open: async () => page,
    async close() {
      state.closed = true;
    },
  });
}
