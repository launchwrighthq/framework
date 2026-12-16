// The Terraform folder and the state store of an `aws` target, which the target and `lw deploy state` share.
import { cp } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { AwsStateDriver } from '../drivers/tfstate/aws.mts';
import type { StateRef, TfStateDriver } from '../drivers/tfstate/contract.mts';
import { type AwsTargetConfig, namesStateDriver, TERRAFORM_SOURCE } from './aws-target-config.mts';
import { refuseLocalState } from './terraform.mts';
import { stateDriverFor } from './tfstate-config.mts';
import type { StateDriverOptions } from './tfstate-settings.mts';

/** The folder that Terraform runs in for the mode of the target. */
export function awsWorkDir(cfg: AwsTargetConfig): string {
  const work = cfg.workDir ?? join('.lw', 'deploy', cfg.target);
  return join(isAbsolute(work) ? work : resolve(cfg.root, work), cfg.mode);
}

function terraformSource(cfg: AwsTargetConfig): string {
  if (!cfg.terraformSource) return TERRAFORM_SOURCE;
  return isAbsolute(cfg.terraformSource) ? cfg.terraformSource : resolve(cfg.root, cfg.terraformSource);
}

/** Copies the Terraform roots into the work folder, after the local state check of both folders. Gives the folder of the mode. */
export async function copyAwsRoots(cfg: AwsTargetConfig): Promise<string> {
  const src = terraformSource(cfg);
  const dir = awsWorkDir(cfg);
  refuseLocalState(join(src, cfg.mode));
  refuseLocalState(dir);
  await cp(src, dirname(dir), { recursive: true, force: true, filter: (p) => !/(^|\/)(\.terraform|terraform\.tfstate[^/]*)$/.test(p) });
  return dir;
}

/** The env of the Terraform child: the region and the static AWS keys of the target. */
export function awsTerraformEnv(cfg: AwsTargetConfig): Record<string, string> {
  const env: Record<string, string> = { AWS_REGION: cfg.region };
  if (cfg.accessKeyId && cfg.secretAccessKey) {
    env.AWS_ACCESS_KEY_ID = cfg.accessKeyId;
    env.AWS_SECRET_ACCESS_KEY = cfg.secretAccessKey;
    if (cfg.sessionToken) env.AWS_SESSION_TOKEN = cfg.sessionToken;
  }
  return env;
}

/**
 * The primary store. With no `state.driver`: the `aws` driver with the key, the region and the
 * DynamoDB lock table of an old config, so an upgrade keeps its store.
 */
export function awsStateDriver(cfg: AwsTargetConfig, request?: StateDriverOptions['request']): TfStateDriver {
  const state = cfg.state;
  if (namesStateDriver(state)) {
    return stateDriverFor(state, { projectRoot: resolve(cfg.root), region: cfg.region, ...(request ? { request } : {}) });
  }
  if (!state.bucket) {
    throw new LaunchwrightError('deploy.aws.state', `${cfg.target}: state.bucket is not set. The aws target keeps Terraform state in S3 with a DynamoDB lock, never in a local file.`, {
      context: { target: cfg.target, key: 'state.bucket' },
    });
  }
  return new AwsStateDriver(
    { bucket: state.bucket, lock: 'dynamodb', ...(state.lockTable ? { lockTable: state.lockTable } : {}) },
    { legacyKey: state.key ?? `${cfg.target}/${cfg.mode}/terraform.tfstate`, region: state.region ?? cfg.region },
  );
}

/** The state of the target: the environment of the state key is the target name, and the root is the mode. */
export function awsStateRef(cfg: AwsTargetConfig): StateRef {
  const project = namesStateDriver(cfg.state) ? (cfg.state.project ?? cfg.project) : cfg.project;
  return { project, environment: cfg.target, root: cfg.mode };
}
