// The tokens and the ports of integrations, deliveries and tags. A port is what the part needs from
// a module that `partners` does not require: the sealed box of `secrets`, the outbound attempt of
// `webhooks` and the job queue. `bootIntegrations` binds each port from its module.
import type { Db } from '@launchwrighthq/db';
import { token } from '@launchwrighthq/kernel';
import type { PostbackMethod } from '../schema.mts';
import type { BrowserIdService } from './browser-ids.mts';
import type { DeliveryService } from './deliveries.mts';
import type { IntegrationService } from './integrations.mts';
import type { IdentitySource, PixelDrivers } from './pixels.mts';
import type { PostbackService } from './postbacks.mts';
import type { TagService } from './tags.mts';

/** Seals a credential at rest. `SealedBox` of `secrets` has this shape. */
export interface CredentialBox {
  seal(plain: string, aad: string): string;
  open(sealed: string, aad: string): string;
}

/** One signed attempt of a postback. */
export interface PostbackSend {
  method: PostbackMethod;
  url: string;
  body: string | null;
  secret: string;
  event: string;
  deliveryId: string;
}

/** What one attempt of a postback gave: the outcome of `attemptDelivery` of `webhooks`. */
export interface SendOutcome {
  kind: 'delivered' | 'retry' | 'permanent';
  status: number | null;
  error?: string;
  durationMs: number;
  retryAfterMs?: number;
  response?: { headers: Record<string, string>; body: string };
}

/** The outbound part of `webhooks` that postbacks use: the address check and one signed attempt. */
export interface PostbackTransport {
  /** Throws 400 when the host is not public or does not resolve. */
  check(url: string): Promise<void>;
  send(req: PostbackSend): Promise<SendOutcome>;
}

/** One job of a delivery. */
export interface DeliveryJob {
  deliveryId: string;
  tenantId: string;
  runAt?: Date;
}

/** Queues the job of each delivery, in the transaction `tx` when given. */
export interface DeliveryQueue {
  enqueue(jobs: readonly DeliveryJob[], tx?: Db): Promise<void>;
}

export const PARTNER_INTEGRATIONS = token<IntegrationService>('partners.integrations');
export const PARTNER_POSTBACKS = token<PostbackService>('partners.postbacks');
export const PARTNER_DELIVERIES = token<DeliveryService>('partners.deliveries');
export const PARTNER_TAGS = token<TagService>('partners.tags');

export const CREDENTIAL_BOX = token<CredentialBox>('partners.credential-box');
export const POSTBACK_TRANSPORT = token<PostbackTransport>('partners.postback-transport');
export const DELIVERY_QUEUE = token<DeliveryQueue>('partners.delivery-queue');
/** The pixel drivers by vendor. Boot binds the four real drivers unless a provider bound others. */
export const PIXEL_DRIVERS = token<PixelDrivers>('partners.pixel-drivers');
/** The browser ids of the visitors, and the default identity of a pixel event. */
export const PARTNER_BROWSER_IDS = token<BrowserIdService>('partners.browser-ids');
/** What the product adds to the identity of a user for the pixel networks. Optional. */
export const PIXEL_IDENTITY = token<IdentitySource>('partners.pixel-identity');
