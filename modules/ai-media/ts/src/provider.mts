import { CONFIG, provider } from '@launchwrighthq/kernel';
import { type AiMediaConfig, aiMediaConfig } from './config.mts';
import { AI_MEDIA_CONFIG } from './tokens.mts';

/**
 * Validates the `ai-media` section at boot and binds it to AI_MEDIA_CONFIG. The drivers run in
 * Python, so this provider builds none: the Python provider checks the driver keys.
 */
export const aiMediaProvider = provider({
  name: 'ai-media',
  requires: ['kernel'],
  config: { section: 'ai-media', schema: aiMediaConfig },
  register(app) {
    app.singleton(AI_MEDIA_CONFIG, (c) => c.get(CONFIG).section<AiMediaConfig>('ai-media'));
  },
});
