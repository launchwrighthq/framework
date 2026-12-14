// The pixel step of the integration wizard: the vendor ids and the token label of each pixel type,
// and the rows of its event map. The vendor events and the default map come from the server, in
// the answer of `GET /integrations`.
import type { IntegrationType } from './integrations-data.tsx';

export type PixelKind = Extract<IntegrationType, 'meta' | 'tiktok' | 'google'>;

export const PIXEL_KINDS: readonly PixelKind[] = ['meta', 'tiktok', 'google'];
export const isPixelKind = (t: IntegrationType): t is PixelKind => (PIXEL_KINDS as readonly string[]).includes(t);

/** The key of the page call of the browser pixel. */
export const PAGEVIEW = 'pageview';

/** Where a row is sent, with its label. */
export const WHERE_OPTIONS = [
  { value: 'server', label: 'Server' },
  { value: 'app', label: 'App' },
  { value: 'both', label: 'Both' },
] as const;

export interface IdField {
  key: string;
  label: string;
  placeholder: string;
  optional: boolean;
}

export interface PixelForm {
  title: string;
  ids: readonly IdField[];
  /** The label of the write-only credential. */
  credential: string;
  vendor: string;
}

export const PIXEL_FORMS: Record<PixelKind, PixelForm> = {
  meta: {
    title: 'Meta Pixel + Conversions API',
    ids: [
      { key: 'pixelId', label: 'Pixel id', placeholder: '15 or 16 digits', optional: false },
      { key: 'testCode', label: 'Test event code (optional)', placeholder: 'TEST12345', optional: true },
    ],
    credential: 'Conversions API access token',
    vendor: 'Meta event',
  },
  tiktok: {
    title: 'TikTok Pixel + Events API',
    ids: [
      { key: 'pixelCode', label: 'Pixel code', placeholder: 'C9K3V1Q8T7RMN2PX', optional: false },
      { key: 'testCode', label: 'Test event code (optional)', placeholder: 'TEST12345', optional: true },
    ],
    credential: 'Events API access token',
    vendor: 'TikTok event',
  },
  google: {
    title: 'Google Ads + GA4',
    ids: [
      { key: 'customerId', label: 'Google Ads customer id', placeholder: '10 digits', optional: true },
      { key: 'loginId', label: 'Manager account id (optional)', placeholder: '10 digits', optional: true },
      { key: 'tagId', label: 'Google tag id (optional)', placeholder: 'AW-11290374', optional: true },
      { key: 'measurementId', label: 'GA4 measurement id', placeholder: 'G-7QK2M9XH4D', optional: true },
    ],
    credential: 'GA4 Measurement Protocol API secret',
    vendor: 'GA4 event',
  },
};

/** One row of an event map, as the server keeps it. */
export type MapRow = { key: string; on: boolean; where?: 'server' | 'app' | 'both' | undefined } & Record<string, unknown>;

/** What the server offers for one pixel type: the row field of the vendor event, the vendor events and the default rows. */
export interface PixelOptions {
  eventField: 'fbEvent' | 'ttEvent' | 'gaEvent';
  events: readonly string[];
  defaults: readonly MapRow[];
}

const isGoal = (key: string): boolean => /^goal\.\d+$/.test(key);

/** Where a row is sent: a row stored before the choice is `app` for `pageview`, else `server`. */
export const whereOf = (row: MapRow): 'server' | 'app' | 'both' => row.where ?? (row.key === PAGEVIEW ? 'app' : 'server');

/**
 * The rows of the map: `pageview`, the fact kinds that are not goals, then the goals in ascending
 * order. A stored row keeps its values; a key with no stored row gets the default of the server.
 */
export function mapRows(options: PixelOptions, kinds: readonly string[], goals: readonly number[], stored: readonly MapRow[] | null): MapRow[] {
  const numbers = [...new Set(goals)].sort((a, b) => a - b);
  const keys = [PAGEVIEW, ...kinds.filter((k) => !isGoal(k)), ...numbers.map((n) => `goal.${n}`)];
  return keys.flatMap((key) => {
    const row = stored?.find((r) => r.key === key) ?? options.defaults.find((r) => r.key === key);
    return row === undefined ? [] : [{ ...row }];
  });
}
