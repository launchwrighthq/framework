import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { BackendBlock } from '../drivers/tfstate/contract.mts';

/**
 * The file that holds the backend block of a state driver. Terraform gives a backend or cloud
 * block in an `_override` file priority over the block of the root.
 */
export const OVERRIDE_FILE = 'lw_state_override.tf.json';

/** The JSON of the override file: `terraform.backend.<type>` or `terraform.cloud`. */
export function renderOverride(block: BackendBlock): string {
  const terraform = block.kind === 'cloud' ? { cloud: block.settings } : { backend: { [block.type]: block.settings } };
  return `${JSON.stringify({ terraform }, null, 2)}\n`;
}

export async function writeOverride(dir: string, block: BackendBlock): Promise<void> {
  const file = join(dir, OVERRIDE_FILE);
  try {
    await writeFile(file, renderOverride(block));
  } catch (cause) {
    throw new LaunchwrightError('deploy.state.override', `cannot write ${file}`, { cause, context: { file } });
  }
}

/** Deletes the override file of a root that has no `state` table any more. A missing file is fine. */
export async function removeOverride(dir: string): Promise<void> {
  const file = join(dir, OVERRIDE_FILE);
  try {
    await rm(file);
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw new LaunchwrightError('deploy.state.override', `cannot delete ${file}`, { cause, context: { file } });
  }
}

/** The numbers of a version such as `1.10.0`, `v1.9.8` or `1.11.0-beta1`, and whether it is a pre-release. */
function versionParts(version: string): { nums: number[]; pre: boolean } {
  const m = /^v?(\d+)\.(\d+)(?:\.(\d+))?(-\S+)?$/.exec(version.trim());
  if (!m) {
    throw new LaunchwrightError('deploy.state.terraform-version', `cannot read the Terraform version "${version}"`, { context: { version } });
  }
  return { nums: [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)], pre: m[4] !== undefined };
}

/** True when `version` is `min` or later. A pre-release of `min` is earlier than `min`. */
export function terraformVersionOk(version: string, min: string): boolean {
  const a = versionParts(version);
  const b = versionParts(min);
  for (let i = 0; i < 3; i += 1) {
    const d = (a.nums[i] ?? 0) - (b.nums[i] ?? 0);
    if (d !== 0) return d > 0;
  }
  return !a.pre || b.pre;
}
