import { token } from '@launchwrighthq/kernel';
import type { IdempotencyStore } from './services/idempotency.mts';
import type { ApiKeyService } from './services/keys.mts';
import type { OAuthService } from './services/oauth.mts';

/** API keys: create, verify, list, revoke. */
export const API_KEYS = token<ApiKeyService>('api.keys');

/** The stored responses of `Idempotency-Key` requests. */
export const IDEMPOTENCY = token<IdempotencyStore>('api.idempotency');

/** OAuth 2.1 for MCP clients: client registration, codes, tokens. */
export const OAUTH = token<OAuthService>('api.oauth');
