import type { OAuthService } from '@launchwrighthq/api';
import { token } from '@launchwrighthq/kernel';
import type { PartnerApiAccess } from '../services/api-access.mts';
import type { PartnerApiKeyService } from '../services/api-keys.mts';
import type { PartnerOAuthApps } from '../services/oauth-apps.mts';
import type { PartnerApi } from './services/build.mts';
import type { PartnerApiEntryRegistry } from './services/catalogue.mts';
import type { ApiConfirmations } from './services/confirmations.mts';
import type { PartnerPromptRegistry } from './services/prompts.mts';

/** The API keys of the partners. */
export const PARTNER_API_KEYS = token<PartnerApiKeyService>('partners.api.keys');

/** The API switch and the hourly limits of a partner. */
export const PARTNER_API_ACCESS = token<PartnerApiAccess>('partners.api.access');

/** The OAuth issuer of the partner console: the service of `api` with the partner scopes and lifetimes. */
export const PARTNER_OAUTH = token<OAuthService>('partners.api.oauth');

/** The connected apps of a partner. */
export const PARTNER_OAUTH_APPS = token<PartnerOAuthApps>('partners.api.apps');

/** The one-time codes and the previews of the two-step writes. */
export const PARTNER_API_CONFIRMATIONS = token<ApiConfirmations>('partners.api.confirmations');

/** The catalogue entries of the product, such as its content entries. */
export const PARTNER_API_ENTRIES = token<PartnerApiEntryRegistry>('partners.api.entries');

/** The MCP prompts of the partner server: the framework prompts, then the prompts of the product. */
export const PARTNER_MCP_PROMPTS = token<PartnerPromptRegistry>('partners.api.prompts');

/** The built partner API: the entries, the route tables and the catalogue. Built at its first read, after boot. */
export const PARTNER_API = token<PartnerApi>('partners.api');
