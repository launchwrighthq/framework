// Mounts the twin routes of the Broadcasts page and of its composer.
import type { TwinBuilder } from '@launchwrighthq/console';
import { broadcastOptions, countAudience, listTemplates, previewBroadcast, removeTemplate, saveTemplate, translateBroadcast, uploadBroadcastArt } from './broadcasts-compose.mts';
import { cancelBroadcast, createBroadcast, getBroadcast, listBroadcasts, requestBroadcast, updateBroadcast } from './broadcasts.mts';

/** The feature switch of the Broadcasts pages and routes: column `broadcasts_enabled`. */
export const BROADCASTS_FEATURE = 'broadcasts';

/**
 * A read needs `broadcasts.read`, a write `broadcasts.write`; the operator needs `partners.read` and
 * reads only. Each route answers 404 to a member while the broadcasts switch of the partner is off;
 * the operator still answers. The literal paths come before `/broadcasts/:id`.
 */
export function mountBroadcastTwins(t: TwinBuilder): void {
  const read = { leaf: 'broadcasts.read', operator: 'partners.read', feature: BROADCASTS_FEATURE };
  const write = { leaf: 'broadcasts.write', operator: 'partners.read', feature: BROADCASTS_FEATURE };
  t.mountTwin('/broadcasts', listBroadcasts, read);
  t.mountTwin('/broadcasts', createBroadcast, write);
  t.mountTwin('/broadcasts/options', broadcastOptions, write);
  t.mountTwin('/broadcasts/audience', countAudience, write);
  t.mountTwin('/broadcasts/preview', previewBroadcast, read);
  t.mountTwin('/broadcasts/translate', translateBroadcast, write);
  t.mountTwin('/broadcasts/art', uploadBroadcastArt, write);
  t.mountTwin('/broadcasts/templates', listTemplates, read);
  t.mountTwin('/broadcasts/templates', saveTemplate, write);
  t.mountTwin('/broadcasts/templates/:id', removeTemplate, write);
  t.mountTwin('/broadcasts/:id', getBroadcast, read);
  t.mountTwin('/broadcasts/:id', updateBroadcast, write);
  t.mountTwin('/broadcasts/:id/request', requestBroadcast, write);
  t.mountTwin('/broadcasts/:id/cancel', cancelBroadcast, write);
}
