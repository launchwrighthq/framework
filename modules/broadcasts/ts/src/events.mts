// The events of `broadcasts`. `CampaignService` emits each one through the kernel event bus after the
// change commits. With the `queue` outbox, the relay delivers it. contracts/events/broadcasts.json
// lists them.
import { defineEvent } from '@launchwrighthq/kernel';
import type { CampaignState } from './schema.mts';

export interface CampaignChangedPayload {
  campaignId: string;
  tenantId: string;
  name: string;
  state: CampaignState;
}

export const campaignCreated = defineEvent<CampaignChangedPayload>('broadcasts.campaign_created');
/** A change of the name, the words, the channels or the audience. The campaign is `draft` again. */
export const campaignUpdated = defineEvent<CampaignChangedPayload>('broadcasts.campaign_updated');
export const campaignDeleted = defineEvent<CampaignChangedPayload>('broadcasts.campaign_deleted');
/** A move to `scheduled`, `sending`, `paused`, `done` or `cancelled`. */
export const campaignStateChanged = defineEvent<CampaignChangedPayload>('broadcasts.campaign_state_changed');
