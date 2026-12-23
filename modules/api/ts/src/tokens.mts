import { token } from '@launchwrighthq/kernel';
import type { IdempotencyStore } from './services/idempotency.mts';
import type { ApiKeyService } from './services/keys.mts';
import type { McpHost, McpPrompt, McpResource } from './services/mcp.mts';
import type { OAuthService } from './services/oauth.mts';

/** API keys: create, verify, list, revoke. */
export const API_KEYS = token<ApiKeyService>('api.keys');

/** The stored responses of `Idempotency-Key` requests. */
export const IDEMPOTENCY = token<IdempotencyStore>('api.idempotency');

/** OAuth 2.1 for MCP clients: client registration, codes, tokens. */
export const OAUTH = token<OAuthService>('api.oauth');

/** The resources of the MCP server. Append to the list; a bound, non-empty list turns on `resources/*`. */
export const MCP_RESOURCES = token<McpResource[]>('api.mcpResources');

/** The prompts of the MCP server of the module. Append to the list; a bound, non-empty list turns on `prompts/*`. */
export const MCP_PROMPTS = token<McpPrompt[]>('api.mcpPrompts');

/** The MCP servers of other hosts. Append to the list; the first host that matches a request answers it. */
export const MCP_HOSTS = token<McpHost[]>('api.mcpHosts');
