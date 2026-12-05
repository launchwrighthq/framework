import { z } from '@launchwrighthq/kernel';

/**
 * Config section `release`. `base` is the branch that `lw release` runs on and
 * pushes. `verify` is the shell command of step 7; a failure restores every file.
 */
/** The budget of one shell command of a release, such as the verify gate: 2 hours. */
export const SHELL_TIMEOUT_MS = 7_200_000;
/** The budget of one git call: 5 minutes, so a push over a slow link can end. */
export const GIT_TIMEOUT_MS = 300_000;

export const releaseConfig = z.strictObject({
  base: z.string().min(1).default('main'),
  verify: z.string().min(1).default('lw verify'),
  /** The budget of one shell command of a release (the verify gate, a lockfile command), in milliseconds. */
  shellTimeoutMs: z.number().int().positive().default(SHELL_TIMEOUT_MS),
  /** The budget of one git call of a release, in milliseconds. */
  gitTimeoutMs: z.number().int().positive().default(GIT_TIMEOUT_MS),
});
export type ReleaseConfig = z.infer<typeof releaseConfig>;
