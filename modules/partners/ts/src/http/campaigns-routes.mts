// Mounts the twin routes of the Campaigns page and of one campaign page.
import type { TwinBuilder } from '@launchwrighthq/console';
import { CAMPAIGNS_FEATURE } from '../services/access.mts';
import { getCampaign } from './campaign-page.mts';
import { archiveCampaign, createCampaign, listCampaigns, previewSpend, saveSpend, updateCampaign } from './campaigns.mts';

/**
 * A read needs `campaigns.read` (the operator leaf of the same name), a write `campaigns.write`
 * (operator `partners.write`). Each route answers 404 to a member while the campaigns switch of the
 * partner is off.
 */
export function mountCampaignTwins(t: TwinBuilder): void {
  const read = { leaf: 'campaigns.read', operator: 'campaigns.read', feature: CAMPAIGNS_FEATURE };
  const write = { leaf: 'campaigns.write', operator: 'partners.write', feature: CAMPAIGNS_FEATURE };
  t.mountTwin('/campaigns', listCampaigns, read);
  t.mountTwin('/campaigns', createCampaign, write);
  t.mountTwin('/campaigns/preview', previewSpend, write);
  t.mountTwin('/campaigns/:id', getCampaign, read);
  t.mountTwin('/campaigns/:id', updateCampaign, write);
  t.mountTwin('/campaigns/:id/archive', archiveCampaign, write);
  t.mountTwin('/campaigns/:id/spend', saveSpend, write);
}
