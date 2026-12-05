import { z } from '@launchwrighthq/kernel';

/**
 * Config section `release`. `base` is the branch that `lw release` runs on and
 * pushes. `verify` is the shell command of step 7; a failure restores every file.
 */
export const releaseConfig = z.strictObject({
  base: z.string().min(1).default('main'),
  verify: z.string().min(1).default('lw verify'),
});
export type ReleaseConfig = z.infer<typeof releaseConfig>;
