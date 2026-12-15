import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { TargetsFile } from './targets.mts';

/**
 * The env keys that the config of a built-in target driver reads, by the names of the deploy
 * `env.toml`. `aws` needs none: it falls back to the default AWS credential chain.
 */
export const TARGET_DRIVER_KEYS: Readonly<Record<string, readonly string[]>> = {
  'compose-ssh': ['DEPLOY_SSH_KEY'],
  digitalocean: ['DIGITALOCEAN_TOKEN', 'DEPLOY_SSH_KEY'],
  'digitalocean-app': ['DIGITALOCEAN_TOKEN'],
  aws: [],
  fake: [],
  'ssh-nodes': ['DEPLOY_SSH_KEY'],
};

/**
 * The keys of the drivers of `targets`, sorted. A project driver adds none: its step names them.
 * Throws `deploy.environments.target` for a target that the targets file lacks.
 */
export function targetKeys(file: TargetsFile, environment: string, targets: readonly string[]): string[] {
  const keys = new Set<string>();
  for (const name of targets) {
    const entry = Object.hasOwn(file.targets, name) ? file.targets[name] : undefined;
    if (entry === undefined) {
      throw new LaunchwrightError('deploy.environments.target', `environment ${environment} names target ${name}, which deploy/targets.toml lacks (targets: ${Object.keys(file.targets).join(', ') || 'none'})`, {
        context: { environment, target: name },
      });
    }
    for (const k of TARGET_DRIVER_KEYS[entry.driver] ?? []) keys.add(k);
  }
  return [...keys].sort();
}
