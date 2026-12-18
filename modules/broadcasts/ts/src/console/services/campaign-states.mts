// The pill of each campaign state on the console pages: its word and its tone.
import type { PillTone } from '@launchwrighthq/console/react';
import type { CampaignState } from '../../schema.mts';

export const STATE_PILLS: Readonly<Record<CampaignState, { label: string; tone: PillTone }>> = {
  draft: { label: 'Draft', tone: 'neutral' },
  scheduled: { label: 'Scheduled', tone: 'info' },
  sending: { label: 'Sending', tone: 'primary' },
  paused: { label: 'Paused', tone: 'warning' },
  done: { label: 'Done', tone: 'success' },
  cancelled: { label: 'Cancelled', tone: 'error' },
};
