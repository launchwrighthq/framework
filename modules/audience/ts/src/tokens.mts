import { token } from '@launchwrighthq/kernel';
import type { AcquisitionService } from './services/acquisitions.mts';
import type { AudienceService } from './services/audience.mts';
import type { ModulesOn } from './services/peers.mts';
import type { SearchConsoleManager } from './services/seo-drivers.mts';
import type { SourceRuleRegistry } from './services/source-rules.mts';
import type { SeoService } from './services/seo.mts';

/** The figures of the Audience page: acquisition, geo, devices, reach and languages. */
export const AUDIENCE = token<AudienceService>('audience');

/** The acquisition records: the write at sign-up and the backfill. */
export const ACQUISITIONS = token<AcquisitionService>('audience.acquisitions');

/** Which optional module (`notify`, `payments`, `telegram`) is on. The provider binds it at boot. */
export const AUDIENCE_MODULES = token<ModulesOn>('audience.modules');

/** The source rules of other modules, after the rules of `audience.sources`. */
export const AUDIENCE_SOURCES = token<SourceRuleRegistry>('audience.sources');

/** The search console import and the figures of the two search console cards. */
export const SEO = token<SeoService>('audience.seo');

/** The search console drivers by engine name. A project adds an engine with `extend`. */
export const SEARCH_CONSOLES = token<SearchConsoleManager>('audience.search-consoles');
