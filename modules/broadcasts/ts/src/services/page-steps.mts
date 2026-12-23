// The page steps: product code that runs in the transaction of each page of a campaign, such as a
// grant for each reader. The writes of a step commit with the delivery rows of the page or not at all.
import type { Db } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { CampaignRow } from '../schema.mts';

/** One person of a page. */
export interface PageRecipient {
  userId: string;
  /** The locale of the words that the person gets. */
  locale: string;
  /** The A/B group, or null for a campaign without a test. */
  group: string | null;
  /** False when no channel of the campaign has an address of the person. */
  reached: boolean;
}

export interface PageStepContext {
  /** The transaction of the page. Write through it only: a page that rolls back runs again. */
  tx: Db;
  campaign: CampaignRow;
  /** The people that this page added. A person gets the steps of one campaign once. */
  recipients: readonly PageRecipient[];
}

/**
 * One step. It runs once per committed page that added a person, and an error rolls the page back. The transaction holds
 * the lock of the campaign row, so a step makes no network call.
 */
export interface PageStep {
  key: string;
  run(ctx: PageStepContext): Promise<void>;
}

const KEY = /^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)*$/;

/** Checks a step and gives it back. Throws `broadcasts.step.invalid` for a bad key. */
export function definePageStep(s: PageStep): PageStep {
  if (!KEY.test(s.key)) throw new LaunchwrightError('broadcasts.step.invalid', `Page step key "${s.key}" is not a dotted camel case name.`, { context: { key: s.key } });
  return s;
}

/** The page steps of the app (token `BROADCAST_PAGE_STEPS`). They run in the order of `register`. */
export class PageStepRegistry {
  private readonly steps = new Map<string, PageStep>();

  /** Adds a step. A second step with a known key throws `broadcasts.step.exists`. */
  register(step: PageStep): this {
    definePageStep(step);
    if (this.steps.has(step.key)) throw new LaunchwrightError('broadcasts.step.exists', `A page step "${step.key}" is registered already.`, { context: { key: step.key } });
    this.steps.set(step.key, step);
    return this;
  }

  /** Runs every step for one page. */
  async run(ctx: PageStepContext): Promise<void> {
    for (const step of this.steps.values()) await step.run(ctx);
  }
}
