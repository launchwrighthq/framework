// The Realtime group of the partner API: the users of the partner online now, on the handler of the
// Realtime page, with its bot filter.
import { getRealtime } from '../../http/realtime.mts';
import { fromTwin, type PartnerApiEntry } from './catalogue.mts';

export const REALTIME_ENTRIES: readonly PartnerApiEntry[] = [
  fromTwin(getRealtime, {
    group: 'realtime',
    path: '/realtime',
    tool: 'realtime_get',
    leaf: 'overview.read',
    errors: [{ status: 404, code: 'partners.bot.unknown', description: 'The partner has no such bot.' }],
  }),
];
