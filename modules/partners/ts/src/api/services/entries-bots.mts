// The Bots group of the partner API: request a bot, change it (a live bot files an edit request)
// and delete it. Each entry runs the twin route of the Bots tab, so the console and the API run one
// handler, and each write is audited there.
import { deleteBot, editBot, requestBot } from '../../http/bots.mts';
import { fromTwin, type PartnerApiEntry } from './catalogue.mts';

const write = 'links.write';
const feature = 'bots';
const operatorLeaf = 'partners.bots';

export const BOT_ENTRIES: readonly PartnerApiEntry[] = [
  fromTwin(requestBot, { group: 'bots', path: '/bots', tool: 'bots_create', leaf: write, feature, operatorLeaf }),
  fromTwin(editBot, { group: 'bots', path: '/bots/:id', tool: 'bots_update', leaf: write, feature, operatorLeaf }),
  fromTwin(deleteBot, { group: 'bots', path: '/bots/:id', tool: 'bots_delete', leaf: write, feature, operatorLeaf, confirm: true }),
];
