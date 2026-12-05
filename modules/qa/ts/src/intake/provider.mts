import { BootError, CONFIG, provider } from '@launchwrighthq/kernel';
import type { QaConfig } from '@launchwrighthq/qa-engine';
import { qaIntakeConfig } from '@launchwrighthq/qa-engine/intake';

/**
 * Checks key `qa.intake` of config section `qa` at boot. A bad key fails with `qa.intake.config`,
 * which names each issue. The drivers load on first use in `lw qa intake`. The library's own
 * `qaIntakeProvider` reads its vendored kernel tokens, so a framework app uses this one.
 */
export const qaIntakeProvider = provider({
  name: 'qa-intake',
  requires: ['kernel', 'qa'],
  register(app) {
    const parsed = qaIntakeConfig.safeParse(app.get(CONFIG).section<QaConfig>('qa').intake);
    if (parsed.success) return;
    const issues = parsed.error.issues.map((i) => `${['qa.intake', ...i.path.map(String)].join('.')}: ${i.message}`).join('; ');
    throw new BootError('qa.intake.config', `Boot failed in module "qa": ${issues}. Check ${app.config.envFile}.`, {
      cause: parsed.error,
      context: { module: 'qa', key: 'qa.intake', envFile: app.config.envFile },
    });
  },
});
