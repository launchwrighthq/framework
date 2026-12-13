import { definePermissions } from '@launchwrighthq/rbac';

/** `referrals.read`: claims, links and figures in the console. `referrals.write`: reject and release claims, set rates. */
export const referralsPermissions = definePermissions('referrals', ['read', 'write']);
