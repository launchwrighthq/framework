// The events of the llm store. `PromptOverrides` and `PriceBook` emit each one through the kernel
// event bus after the change. With the `queue` outbox, the relay delivers it, so a replica can drop
// its cached overrides and prices. contracts/events/llm.json lists them.
import { defineEvent } from '@launchwrighthq/kernel';

export interface PromptPublishedPayload {
  /** The path of the prompt file in the prompt folder. */
  path: string;
  version: number;
}

export interface PriceSetPayload {
  driver: string;
  /** `*` is the rate of every model of the driver. */
  model: string;
  /** The start of the rate as an ISO time. */
  effectiveFrom: string;
}

/** A new version of a prompt override was stored. */
export const promptPublished = defineEvent<PromptPublishedPayload>('llm.prompt_published');
/** A rate was added, or the rate of one driver, model and start was replaced. */
export const priceSet = defineEvent<PriceSetPayload>('llm.price_set');
