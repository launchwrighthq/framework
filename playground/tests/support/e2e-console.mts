// The browser side of the console e2e tests: an operator sign-in, the fixture console, the wait
// for a saved preference, and a hold on API answers, so a test sees the state before the data.
import { join } from 'node:path';
import type { Page, Request, Route } from '@playwright/test';

/** The path of the operator sign-in of the app server. `name` sets the display name. */
export const OPERATOR_PATH = '/__e2e/operator';
/** The display name of an operator when the request names none. */
export const OPERATOR_NAME = 'Ada Lovelace';
/** The label of the role of each operator: the footer shows it. */
export const OPERATOR_ROLE = 'Support lead';

/** Signs in a new operator who holds every leaf. Gives its user id. */
export async function signInOperator(page: Page, name: string = OPERATOR_NAME): Promise<string> {
  const answer = await page.goto(`${OPERATOR_PATH}?${new URLSearchParams({ name }).toString()}`);
  if (answer === null || !answer.ok()) throw new Error(`${OPERATOR_PATH} answered ${answer?.status() ?? 'nothing'}`);
  return ((await answer.json()) as { userId: string }).userId;
}

const FIXTURE_MAIN = join(import.meta.dirname, 'e2e-console-main.tsx');

/** Loads `e2e-console-main.tsx` in place of the console entry, so the fixture pages are in the route table. */
export async function fixtureConsole(page: Page): Promise<void> {
  await page.route(
    (url) => url.pathname === '/src/main.tsx',
    (route) => route.fulfill({ contentType: 'text/javascript', body: `import ${JSON.stringify(`/@fs${FIXTURE_MAIN}`)};` }),
  );
}

/** Resolves when the console has saved the preference `key` on the server. */
export async function preferenceSaved(page: Page, key: string): Promise<void> {
  const path = `/v1/console/preferences/${encodeURIComponent(key)}`;
  const saved = await page.waitForResponse((r) => r.request().method() === 'PUT' && new URL(r.url()).pathname === path);
  if (!saved.ok()) throw new Error(`PUT ${path} answered ${saved.status()}`);
}

export interface Hold {
  /** The requests held so far. */
  requests(): Request[];
  /** Lets every held request and each later one through. */
  release(): Promise<void>;
}

/** Holds each API request whose path matches `path` until `release()`. */
export async function holdRequests(page: Page, path: RegExp): Promise<Hold> {
  const held: Route[] = [];
  let open = false;
  const matcher = (url: URL): boolean => path.test(url.pathname);
  const handler = async (route: Route): Promise<void> => {
    if (open) return route.continue();
    held.push(route);
  };
  await page.route(matcher, handler);
  return {
    requests: () => held.map((r) => r.request()),
    release: async () => {
      open = true;
      await Promise.all(held.splice(0).map((r) => r.continue()));
      await page.unroute(matcher, handler);
    },
  };
}
