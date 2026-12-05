import { CONFIG, LaunchwrightError, provider } from '@launchwrighthq/kernel';
import { type TestingConfig, testingConfig } from './config.mts';
import { TESTING_CONFIG, TESTING_TARGET } from './tokens.mts';

/**
 * Validates the `testing` config section and binds it as TESTING_CONFIG. boot() binds the test
 * targets as TESTING_TARGET and builds every target, so a bad target key fails at boot. The
 * targets load in boot(), not at import: every test file imports the package root
 * (tests/guards/root-entry.test.mts).
 */
export const testingProvider = provider({
  name: 'testing',
  requires: ['kernel'],
  config: { section: 'testing', schema: testingConfig },
  register(app) {
    app.singleton(TESTING_CONFIG, (c) => c.get(CONFIG).section<TestingConfig>('testing'));
  },
  async boot(app) {
    const { targetManager } = await import('./services/targets.mts');
    const config = app.get(CONFIG);
    const sections: Record<string, unknown> = { testing: config.section<TestingConfig>('testing') };
    try {
      sections.ci = config.section('ci');
    } catch (err) {
      if (!(err instanceof LaunchwrightError) || err.code !== 'kernel.config.missing') throw err;
    }
    const targets = targetManager(
      app.get(TESTING_CONFIG),
      {
        local: async (args, io) => {
          const { testCommand } = await import('./commands/test.command.mts');
          return testCommand.run(['--target', 'local', '--args-from-env'], { ...io, config: sections, env: { ...process.env, LW_TEST_ARGS: JSON.stringify(args) } });
        },
      },
      app,
    );
    app.instance(TESTING_TARGET, targets);
    targets.checkDrivers();
  },
});
