import { CONFIG, provider } from '@launchwrighthq/kernel';
import { type LabConfig, labConfig } from './config.mts';
import { LAB_CONFIG } from './tokens.mts';

/** Binds `LAB_CONFIG`, the parsed config section `lab`. The lab writes files in `lab/` only. */
export const labProvider = provider({
  name: 'lab',
  requires: ['kernel'],
  config: { section: 'lab', schema: labConfig },
  register(app) {
    app.singleton(LAB_CONFIG, (c) => c.get(CONFIG).section<LabConfig>('lab'));
  },
});
