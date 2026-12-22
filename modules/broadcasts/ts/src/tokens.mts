import { token } from '@launchwrighthq/kernel';
import type { AudienceRegistry } from './services/audience.mts';
import type { CampaignService } from './services/campaigns.mts';
import type { CampaignGroups } from './services/groups.mts';
import type { MarkupRegistry } from './services/markup.mts';
import type { PageStepRegistry } from './services/page-steps.mts';
import type { Templates } from './services/templates.mts';
import type { Translator } from './services/translate.mts';

/** The campaigns: create, edit, schedule, send, pause, resume, cancel, pages and stats. */
export const BROADCASTS = token<CampaignService>('broadcasts');

/** The audience criteria. A product adds its own: `app.get(BROADCAST_CRITERIA).register(defineCriterion(...))`. */
export const BROADCAST_CRITERIA = token<AudienceRegistry>('broadcasts.criteria');

/** The markup tokens that a page job fills per reader. A product adds its own: `app.get(BROADCAST_MARKUP).register(defineMarkupToken(...))`. */
export const BROADCAST_MARKUP = token<MarkupRegistry>('broadcasts.markup');

/** The steps that run in the transaction of each page. A product adds its own: `app.get(BROADCAST_PAGE_STEPS).register(definePageStep(...))`. */
export const BROADCAST_PAGE_STEPS = token<PageStepRegistry>('broadcasts.page_steps');

/** The saved templates. */
export const BROADCAST_TEMPLATES = token<Templates>('broadcasts.templates');

/**
 * The A/B groups of a campaign. The provider binds it over `abtests` when that module is in the
 * app. Without it, a campaign that names a test is refused with `broadcasts.abtest.unavailable`.
 */
export const BROADCAST_GROUPS = token<CampaignGroups>('broadcasts.groups');

/** The translation draft. The provider binds it over `llm` when that module is in the app. */
export const BROADCAST_TRANSLATOR = token<Translator>('broadcasts.translator');
