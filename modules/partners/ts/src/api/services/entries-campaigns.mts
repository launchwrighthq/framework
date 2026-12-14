// The Campaigns group of the partner API. Each entry runs the twin route of the Campaigns page, so
// the console and the API run one handler.
import { getCampaign } from '../../http/campaign-page.mts';
import { archiveCampaign, createCampaign, listCampaigns, previewSpend, saveSpend, updateCampaign } from '../../http/campaigns.mts';
import { fromTwin, type PartnerApiEntry } from './catalogue.mts';

const read = 'campaigns.read';
const write = 'campaigns.write';

export const CAMPAIGN_ENTRIES: readonly PartnerApiEntry[] = [
  fromTwin(listCampaigns, { group: 'campaigns', path: '/campaigns', tool: 'campaigns_list', leaf: read }),
  fromTwin(getCampaign, { group: 'campaigns', path: '/campaigns/:id', tool: 'campaigns_get', leaf: read, cost: 'heavy' }),
  fromTwin(createCampaign, { group: 'campaigns', path: '/campaigns', tool: 'campaigns_create', leaf: write }),
  fromTwin(previewSpend, { group: 'campaigns', path: '/campaigns/preview', tool: 'campaigns_spend_preview', leaf: write }),
  fromTwin(updateCampaign, { group: 'campaigns', path: '/campaigns/:id', tool: 'campaigns_update', leaf: write }),
  fromTwin(archiveCampaign, { group: 'campaigns', path: '/campaigns/:id/archive', tool: 'campaigns_archive', leaf: write, confirm: true }),
  fromTwin(saveSpend, { group: 'campaigns', path: '/campaigns/:id/spend', tool: 'campaigns_spend_save', leaf: write }),
];

