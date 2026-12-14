// Mounts the twin routes of the Campaigns page and of one campaign page.
import type { TwinBuilder } from '@launchwrighthq/console';
import { getCampaign } from './campaign-page.mts';
import { archiveCampaign, createCampaign, listCampaigns, previewSpend, saveSpend, updateCampaign } from './campaigns.mts';

/** A read needs `campaigns.read` (operator `partners.read`), a write `campaigns.write` (operator `partners.write`). */
export function mountCampaignTwins(t: TwinBuilder): void {
  const read = { leaf: 'campaigns.read', operator: 'partners.read' };
  const write = { leaf: 'campaigns.write', operator: 'partners.write' };
  t.mountTwin('/campaigns', listCampaigns, read);
  t.mountTwin('/campaigns', createCampaign, write);
  t.mountTwin('/campaigns/preview', previewSpend, write);
  t.mountTwin('/campaigns/:id', getCampaign, read);
  t.mountTwin('/campaigns/:id', updateCampaign, write);
  t.mountTwin('/campaigns/:id/archive', archiveCampaign, write);
  t.mountTwin('/campaigns/:id/spend', saveSpend, write);
}
