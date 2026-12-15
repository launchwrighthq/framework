// The check of a built image on the deploying machine, after its build and before its push.
import { isAbsolute, join } from 'node:path';
import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import type { RunContext } from '../drivers/step/contract.mts';
import { failureLine, type ProcessRunner } from './process-runner.mts';
import type { BuildRequest, Registry } from './registry.mts';

/**
 * The check of one image: a command that the deploying machine runs in the project root, with
 * `LW_IMAGE` set to the local image reference. `run` is a path from the project root when it holds
 * a `/`, else a command on PATH.
 */
export const imageCheck = z.strictObject({
  run: z.string().min(1),
  args: z.array(z.string()).default([]),
});
export type ImageCheck = z.infer<typeof imageCheck>;

/** The line that a plan and an apply print for the check of `image`. */
export function checkLine(image: string, check: ImageCheck): string {
  return `check ${image}: ${[check.run, ...check.args].join(' ')}`;
}

/**
 * Builds `req` into the local image store and runs the check of `image` on it. Throws
 * `deploy.step.images.check` when the registry cannot build without a push, or when the check
 * exits non-zero. The caller pushes the image only after this returns.
 */
export async function checkImage(registry: Registry, req: BuildRequest, image: string, check: ImageCheck, ctx: Pick<RunContext, 'root' | 'env' | 'log'>, run: ProcessRunner): Promise<void> {
  if (registry.load === undefined) {
    throw new LaunchwrightError('deploy.step.images.check', `image ${image} has a check, and the registry cannot build ${req.ref} without a push`, { context: { image } });
  }
  ctx.log(checkLine(image, check));
  await registry.load(req, ctx.log);
  const command = check.run.includes('/') && !isAbsolute(check.run) ? join(ctx.root, check.run) : check.run;
  const r = await run({ command, args: check.args, cwd: ctx.root, env: { ...ctx.env, LW_IMAGE: req.ref } }, ctx.log);
  if (r.code !== 0) {
    throw new LaunchwrightError('deploy.step.images.check', `the check of image ${image} (${check.run}) exited ${r.code}: ${failureLine(r)}; ${req.ref} is not pushed`, { context: { image, code: r.code } });
  }
}
