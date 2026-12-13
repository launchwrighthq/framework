import { token } from '@launchwrighthq/kernel';
import type { IdempotencyStore } from './services/idempotency.mts';
import type { ApiKeyService } from './services/keys.mts';
import type { McpResource } from './services/mcp.mts';
import type { OAuthService } from './services/oauth.mts';

/** API keys: create, verify, list, revoke. */
export const API_KEYS = token<ApiKeyService>('api.keys');

/** The stored responses of `Idempotency-Key` requests. */
export const IDEMPOTENCY = token<IdempotencyStore>('api.idempotency');

/** OAuth 2.1 for MCP clients: client registration, codes, tokens. */
export const OAUTH = token<OAuthService>('api.oauth');

/** The resources of the MCP server. Append to the list; a bound, non-empty list turns on `resources/*`. */
export const MCP_RESOURCES = token<McpResource[]>('api.mcpResources');
