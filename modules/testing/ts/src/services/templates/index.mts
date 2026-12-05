// The tier templates of `lw make:test` and of the lw-testing skill, one file per tier.
import type { Tier } from '../tiers.mts';
import { contractTemplate } from './contract.mts';
import { e2eTemplate } from './e2e.mts';
import { guardsTemplate } from './guards.mts';
import { integrationTemplate } from './integration.mts';
import { liveTemplate } from './live.mts';
import type { TierTemplate } from './template.mts';
import { unitTemplate } from './unit.mts';

export { fill, type LanguageTemplate, PLACEHOLDER, TEST_APP, type TierTemplate } from './template.mts';

/** The template of each tier, in tier order. */
export const TEMPLATES: Record<Tier, TierTemplate> = {
  unit: unitTemplate,
  contract: contractTemplate,
  integration: integrationTemplate,
  guards: guardsTemplate,
  e2e: e2eTemplate,
  live: liveTemplate,
};
