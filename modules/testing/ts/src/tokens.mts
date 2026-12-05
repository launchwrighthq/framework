import { token } from '@launchwrighthq/kernel';
import type { TestingConfig } from './config.mts';
import type { TestTargetManager } from './services/targets.mts';

/** The parsed `testing` config section: test targets, seed and worker override. */
export const TESTING_CONFIG = token<TestingConfig>('testing.config');

/** The test targets: `app.get(TESTING_TARGET).driver('devbox-ssh').run(args, opts)`. */
export const TESTING_TARGET = token<TestTargetManager>('testing.target');
