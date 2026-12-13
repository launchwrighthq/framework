// The public API of @launchwrighthq/partners.
export { type PartnersConfig, partnersConfig, type PartnerSwitches, switchesConfig } from './config.mts';
export { memberAdded, type MemberPayload, memberRemoved, partnerCreated, type PartnerPayload, partnerStateChanged, type PartnerStatePayload } from './events.mts';
export { getPartnerMe, postConsoleLink } from './http/console-link.mts';
export { partnersPermissions } from './permissions.mts';
export { partnersProvider } from './provider.mts';
export { partnersRoutes } from './routes.mts';
export { CPA_RULES, type MemberRow, members, PARTNER_STATUSES, type PartnerRow, partners, partnersTables, type PartnerStatus, PAYOUT_MODELS } from './schema.mts';
export { LOGIN_AS_LEAF, partnerFeatures, type PartnerPrincipal, partnerResolver, type ResolverDeps } from './services/access.mts';
export { type AccessHook, AccessHookRegistry, type AccessLoss } from './services/access-hooks.mts';
export { AccountResolver, type HandleLookup, type ResolvedAccount, telegramHandle } from './services/accounts.mts';
export { partnerError, partnerMissing } from './services/errors.mts';
export { holdsLeaf, PARTNER_LEAF_NAMES, PartnerLeafRegistry } from './services/leaves.mts';
export { type Granter, type InviteLink, type MemberDeps, MemberService, OWNER_ROW, type RosterRow } from './services/members.mts';
export {
  checkName,
  type ConsoleAccess,
  lockAccount,
  type NewPartner,
  PARTNER_KIND,
  PARTNER_NAME_MAX,
  PARTNER_STATES,
  type PartnerDeps,
  type PartnerListRow,
  type PartnerPageQuery,
  PartnerService,
  type PartnerStateFilter,
  SLUG,
  type UserPartner,
} from './services/partners.mts';
export { LOGIN_AS_IDLE_MS, type LinkMinter, PARTNER_LINK_KINDS, PARTNER_LINKS, type SignInDeps, type SignInLink, PartnerSignIn } from './services/sign-in.mts';
export { PARTNER_ACCESS_HOOKS, PARTNER_ACCOUNTS, PARTNER_LEAVES, PARTNER_MEMBERS, PARTNER_SIGN_IN, PARTNERS } from './tokens.mts';
