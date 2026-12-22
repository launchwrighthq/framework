// @launchwrighthq/partners/api: the partner API. One catalogue gives the routes under `/v1/partner`,
// the MCP tools of the partner host, the reference in Markdown and OpenAPI, and the proxy tools of
// the operator. Keys, OAuth apps and the API switch live in `../services`.
export { setApiAccess } from './http/access.mts';
export { apiDocs, apiDocsMarkdown, apiDocsOpenApi, createKey, getApiAccess, listApps, listKeys, mountApiTwins, revokeApp, revokeKey, rotateKey } from './http/keys.mts';
export { decideConsent, getConsent, OAUTH_ROUTES, partnerRegisterHandler, partnerRevokeHandler, partnerTokenHandler } from './http/oauth.mts';
export { CONFIRMATIONS_PRUNE_TASK, partnerApiProvider, partnerOAuthConfig } from './provider.mts';
export { partnerApiRoutes } from './routes.mts';
export { ADMIN_PREFIX, buildPartnerApi, type PartnerApi, partnerApiEntries } from './services/build.mts';
export { API_GROUPS, API_KEY_LENGTH, apiEntry, type ApiGroup, type EntryCall, fromTwin, isWrite, PARTNER_API_PREFIX, type PartnerApiEntry, PartnerApiEntryRegistry } from './services/catalogue.mts';
export { ApiConfirmations, CONFIRMATION_MS, type ConfirmationKey } from './services/confirmations.mts';
export { admits, callerOf, enter, entryGate, keyCaller, PARTNER_API_AUTH, partnerApiGuard, type PartnerCaller, scopeOf, tokenCaller } from './services/door.mts';
export { partnerMcpHost, PARTNER_OAUTH_PATHS } from './services/mcp.mts';
export { FRAMEWORK_PROMPTS, type PartnerPrompt, PartnerPromptRegistry } from './services/prompts.mts';
export { apiOrigin, REFERENCE_TITLE, referenceContents, referenceMarkdown, referenceOpenApi, type ReferenceRoute } from './services/reference.mts';
export {
  PARTNER_API,
  PARTNER_API_ACCESS,
  PARTNER_API_CONFIRMATIONS,
  PARTNER_API_ENTRIES,
  PARTNER_API_KEYS,
  PARTNER_MCP_PROMPTS,
  PARTNER_OAUTH,
  PARTNER_OAUTH_APPS,
} from './tokens.mts';
export { API_LIMIT_MAX, API_LIMITS, type ApiAccessPatch, chargeCall, COST_CLASSES, type CostClass, limitsOf, PartnerApiAccess } from '../services/api-access.mts';
export { API_KEY_NAME_MAX, API_KEY_PREFIX, API_KEYS_MAX, type KeyWriter, PartnerApiKeyService } from '../services/api-keys.mts';
export { type ConnectedApp, PARTNER_SCOPES, PartnerOAuthApps, type PartnerScopeName } from '../services/oauth-apps.mts';
export { API_KEY_ACCESS, type ApiKeyAccess, partnerApiConfirmations, partnerApiKeys, type PartnerApiKeyRow, partnerApiTables } from '../schema.mts';
