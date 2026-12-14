// The Landings group of the partner API: the gallery of the partner and the public landings, on the
// handlers of the Landings tab.
import { listLandings, offeredLandings } from '../../http/landings.mts';
import { fromTwin, type PartnerApiEntry } from './catalogue.mts';

const READ = 'links.read';

export const LANDING_ENTRIES: readonly PartnerApiEntry[] = [
  fromTwin(listLandings, {
    group: 'landings',
    path: '/landings',
    tool: 'landings_list',
    leaf: READ,
    summary: 'The landings of the partner and every public landing, each with its item, state, live variants and the links that show it',
  }),
  fromTwin(offeredLandings, {
    group: 'landings',
    path: '/landings/offered',
    tool: 'landings_offered',
    leaf: READ,
    summary: 'The public landings that any partner may show on a landing link',
  }),
];
