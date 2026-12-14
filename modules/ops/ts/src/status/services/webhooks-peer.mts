// The optional peer `webhooks` of ops: the status app checks the `Lw-Signature` of each post of
// the status Worker with its `lwSignature`. It loads through `optionalPeer` with a variable
// specifier, and the types list only what the status app calls, so a project without `webhooks`
// type-checks the ops sources. The route tests of the status app call the real package.
import { LaunchwrightError, optionalPeer } from '@launchwrighthq/kernel';

const WEBHOOKS_PEER = '@launchwrighthq/webhooks';

/** A verified body: the delivery id that the signature covers, and the text. */
export interface VerifiedPost {
  readonly dedupeKey: string | undefined;
  text(): string;
}

/** A signature scheme of `webhooks`. The status app only hands it to verifyInbound(). */
export interface PeerVerifier {
  readonly name: string;
}

/** The members of `@launchwrighthq/webhooks` that the status app calls. */
export interface WebhooksPeer {
  lwSignature(secret: string, toleranceSec?: number): PeerVerifier;
  /** Throws LaunchwrightError `webhooks.inbound.<reason>` when the check fails. */
  verifyInbound(rawBody: Uint8Array, headers: Headers, verifier: PeerVerifier, opts?: { now?: number }): VerifiedPost;
}

/** `@launchwrighthq/webhooks`. Throws `ops.status.webhooks` when it is not installed. */
export async function webhooksPeer(): Promise<WebhooksPeer> {
  const peer = await optionalPeer<WebhooksPeer>(WEBHOOKS_PEER, () => import(/* @vite-ignore */ WEBHOOKS_PEER));
  if (peer === undefined) {
    throw new LaunchwrightError('ops.status.webhooks', 'The status Worker routes check the Lw-Signature with the webhooks module: run lw add webhooks', {
      context: { peer: WEBHOOKS_PEER },
    });
  }
  return peer;
}
