// The dynamic config keys of the playground. `lw config types --out apps/api/src/modules/settings/services/config.gen.mts`
// writes their typed accessors.
import { mergeConfigRegistries } from '@launchwrighthq/config';
import { abtestsCatalog } from '../../../domain/abtests/catalog.mts';
import { notesConfig, notesFlags } from '../../notes/index.mts';

/** The registry that the app provider binds as `CONFIG_REGISTRY`. */
export const playgroundConfig = mergeConfigRegistries(notesConfig, notesFlags, abtestsCatalog.registry);
