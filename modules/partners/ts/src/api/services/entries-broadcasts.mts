// The Broadcasts group of the partner API. Each entry runs the twin route of the Broadcasts page, so
// the console and the API run one handler. An operator writes no broadcast for a partner, so the
// writes have no proxy tool.
import { cancelBroadcast, createBroadcast, getBroadcast, listBroadcasts, requestBroadcast, updateBroadcast } from '../../http/broadcasts.mts';
import { previewBroadcast } from '../../http/broadcasts-compose.mts';
import { fromTwin, type PartnerApiEntry } from './catalogue.mts';

const read = 'broadcasts.read';
const write = 'broadcasts.write';
const feature = 'broadcasts';

export const BROADCAST_ENTRIES: readonly PartnerApiEntry[] = [
  fromTwin(listBroadcasts, { group: 'broadcasts', path: '/broadcasts', tool: 'broadcasts_list', leaf: read, feature }),
  fromTwin(getBroadcast, { group: 'broadcasts', path: '/broadcasts/:id', tool: 'broadcasts_get', leaf: read, feature }),
  fromTwin(createBroadcast, { group: 'broadcasts', path: '/broadcasts', tool: 'broadcasts_create', leaf: write, feature, partnerOnly: true }),
  fromTwin(previewBroadcast, { group: 'broadcasts', path: '/broadcasts/preview', tool: 'broadcasts_preview', leaf: read, feature, operatorLeaf: 'partners.read' }),
  fromTwin(updateBroadcast, { group: 'broadcasts', path: '/broadcasts/:id', tool: 'broadcasts_update', leaf: write, feature, partnerOnly: true }),
  fromTwin(requestBroadcast, { group: 'broadcasts', path: '/broadcasts/:id/request', tool: 'broadcasts_request', leaf: write, feature, partnerOnly: true }),
  fromTwin(cancelBroadcast, { group: 'broadcasts', path: '/broadcasts/:id/cancel', tool: 'broadcasts_cancel', leaf: write, feature, partnerOnly: true }),
];
