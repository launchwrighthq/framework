// The Integrations and postbacks and the Tags groups of the partner API. A secret never changes
// through the API: the signing secret rotates on the console only, and a token goes in, never out.
import {
  createIntegration,
  createPostback,
  getIntegration,
  listIntegrations,
  removeIntegration,
  removePostback,
  testIntegration,
  updateIntegration,
  updatePostback,
} from '../../http/integrations.mts';
import { createTag, deleteTag, listTags, setRowTags } from '../../http/tags.mts';
import { fromTwin, type PartnerApiEntry } from './catalogue.mts';

const READ = 'integrations.read';
const WRITE = 'integrations.write';

const integrations: PartnerApiEntry[] = [
  fromTwin(listIntegrations, { group: 'integrations', path: '/integrations', tool: 'integrations_list', leaf: READ }),
  fromTwin(getIntegration, { group: 'integrations', path: '/integrations/:id', tool: 'integrations_get', leaf: READ }),
  fromTwin(createIntegration, { group: 'integrations', path: '/integrations', tool: 'integrations_create', leaf: WRITE }),
  fromTwin(updateIntegration, { group: 'integrations', path: '/integrations/:id', tool: 'integrations_update', leaf: WRITE }),
  fromTwin(removeIntegration, { group: 'integrations', path: '/integrations/:id', tool: 'integrations_remove', leaf: WRITE, confirm: true }),
  fromTwin(testIntegration, { group: 'integrations', path: '/integrations/:id/test', tool: 'integrations_test', leaf: WRITE }),
  fromTwin(createPostback, { group: 'integrations', path: '/integrations/:id/postbacks', tool: 'postbacks_create', leaf: WRITE }),
  fromTwin(updatePostback, { group: 'integrations', path: '/postbacks/:postbackId', tool: 'postbacks_update', leaf: WRITE }),
  fromTwin(removePostback, { group: 'integrations', path: '/postbacks/:postbackId', tool: 'postbacks_remove', leaf: WRITE, confirm: true }),
];

const TAG_READ = ['links.read', READ];
const TAG_WRITE = ['links.write', WRITE];

const tags: PartnerApiEntry[] = [
  fromTwin(listTags, { group: 'tags', path: '/tags', tool: 'tags_list', leaf: TAG_READ }),
  fromTwin(createTag, { group: 'tags', path: '/tags', tool: 'tags_create', leaf: TAG_WRITE }),
  fromTwin(setRowTags, { group: 'tags', path: '/tags/rows', tool: 'tags_set', leaf: TAG_WRITE }),
  fromTwin(deleteTag, { group: 'tags', path: '/tags/:id', tool: 'tags_delete', leaf: TAG_WRITE, confirm: true }),
];

export const SETUP_ENTRIES: readonly PartnerApiEntry[] = [...integrations, ...tags];
