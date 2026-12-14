import { token } from '@launchwrighthq/kernel';
import type { RequestNotices } from './services/notices.mts';
import type { Approvals } from './services/types.mts';

/**
 * The approval queue and its kind registry. A module adds its kinds in its own `register()`:
 * `app.get(APPROVALS).register(kind)`.
 */
export const APPROVALS = token<Approvals>('approvals');

/**
 * The staff notice of a new request. Add a channel after boot, such as
 * `app.get(APPROVAL_NOTICES).use(notifyNoticeChannel(app.get(NOTIFY)))`. Without a channel, no
 * notice goes.
 */
export const APPROVAL_NOTICES = token<RequestNotices>('approvals.notices');
