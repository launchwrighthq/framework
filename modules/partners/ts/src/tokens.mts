import { token } from '@launchwrighthq/kernel';
import type { AccessHookRegistry } from './services/access-hooks.mts';
import type { AccountResolver } from './services/accounts.mts';
import type { CampaignService } from './services/campaigns.mts';
import type { PartnerLeafRegistry } from './services/leaves.mts';
import type { MemberService } from './services/members.mts';
import type { PartnerService } from './services/partners.mts';
import type { PartnerSignIn } from './services/sign-in.mts';

/** Partners: create, read, list, switch, rename, hand over and remove. */
export const PARTNERS = token<PartnerService>('partners.partners');

/** The members of a partner: roster, add, change leaves, remove. */
export const PARTNER_MEMBERS = token<MemberService>('partners.members');

/** The one-time sign-in links of the partner console. */
export const PARTNER_SIGN_IN = token<PartnerSignIn>('partners.sign-in');

/** The account behind a typed user id, email or Telegram id. */
export const PARTNER_ACCOUNTS = token<AccountResolver>('partners.accounts');

/**
 * The leaves of the partner console: the 21 framework leaves, then the leaves of the product. A
 * product registers its leaves in `register()`, after `partnersProvider`.
 */
export const PARTNER_LEAVES = token<PartnerLeafRegistry>('partners.leaves');

/** The work that runs when a person loses a partner. A module that keeps partner credentials adds a hook. */
export const PARTNER_ACCESS_HOOKS = token<AccessHookRegistry>('partners.access-hooks');

/** The campaigns of a partner: create, edit, archive, the spend import and the imported campaigns of the ad tooling. */
export const PARTNER_CAMPAIGNS = token<CampaignService>('partners.campaigns');
