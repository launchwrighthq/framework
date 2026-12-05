// The events of `api`. `ApiKeyService` and `OAuthService` emit each one through the kernel event
// bus after the change commits. With the `queue` outbox, the relay delivers it. No payload holds a
// key, a token or a hash. contracts/events/api.json lists them.
import { defineEvent } from '@launchwrighthq/kernel';

export interface KeyChangedPayload {
  keyId: string;
  tenantId: string;
  userId: string;
  /** The lookup part of the key, as the console shows it. */
  prefix: string;
  scopes: string[];
}

export interface ClientRegisteredPayload {
  clientId: string;
  name: string;
}

export interface GrantChangedPayload {
  grantId: string;
  tenantId: string;
  userId: string;
  clientId: string;
}

export const keyCreated = defineEvent<KeyChangedPayload>('api.key_created');
export const keyRevoked = defineEvent<KeyChangedPayload>('api.key_revoked');
/** A new secret on the same key row. The old secret stops at once. */
export const keyRotated = defineEvent<KeyChangedPayload>('api.key_rotated');
export const clientRegistered = defineEvent<ClientRegisteredPayload>('api.client_registered');
/** A code exchange made a grant, with config `api.oauth.grants`. */
export const grantCreated = defineEvent<GrantChangedPayload>('api.grant_created');
export const grantRevoked = defineEvent<GrantChangedPayload & { reason: string }>('api.grant_revoked');
