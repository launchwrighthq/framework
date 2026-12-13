import type { Driver } from '@launchwrighthq/kernel';

/** The version of the search console driver interface. A breaking change bumps it. */
export const SEARCH_CONSOLE_SPEC_VERSION = '1';

/**
 * The reports a search console driver reads.
 * - `queries`: clicks, impressions and position per day and search query.
 * - `pages`: the same per day and landing page address. Yandex has no such report.
 */
export const SEARCH_CONSOLE_CAPABILITIES = ['queries', 'pages'] as const;
export type SearchConsoleReport = (typeof SEARCH_CONSOLE_CAPABILITIES)[number];

/** The error code prefix of every search console driver. */
export const SEARCH_CONSOLE_AREA = 'audience.search-console';

/** One site of one engine: the address as the engine names it and the credential from the secret store. */
export interface SearchConsoleSite {
  /** For example `sc-domain:example.com`, `https://example.com/` or a Yandex host id. */
  address: string;
  /** Google: the service account key JSON. Bing: the API key. Yandex: the OAuth token. */
  credential: string;
}

/** UTC days `YYYY-MM-DD`, both ends included. */
export interface SearchConsoleWindow {
  from: string;
  to: string;
}

/** One figure of one day. `position` is the mean position of the impressions, 1 or more. */
export interface SearchConsoleRow {
  day: string;
  /** The search query, or the page address of the `pages` report. */
  key: string;
  clicks: number;
  impressions: number;
  position: number;
}

/**
 * A search console. `read` gives the rows of one report for each day of the window; a report that
 * the driver lacks throws `audience.search-console.unsupported`. A refused credential throws
 * `audience.search-console.auth`. No result, no error and no log line holds the credential.
 */
export interface SearchConsoleDriver extends Driver {
  /** How many days back the engine serves, counted from today. */
  readonly maxDays: number;
  read(report: SearchConsoleReport, site: SearchConsoleSite, window: SearchConsoleWindow): Promise<SearchConsoleRow[]>;
}
