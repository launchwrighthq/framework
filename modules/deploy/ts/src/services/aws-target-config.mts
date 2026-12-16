import { dirname, join } from 'node:path';
import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import { awsCredentials, bothKeys } from './aws.mts';
import { cloudflareRanges } from './cloudflare-ips.mts';
import { composeService } from './compose.mts';
import { TERRAFORM_TIMEOUT_MS } from './terraform.mts';
import { checkStateSeal, type StateConfig, stateConfig, stateMirrorConfig, stateSealShape } from './tfstate-config.mts';

/** The Terraform roots that ship with the module: `fargate`, `ec2`, `cluster` and their `modules`. */
export const TERRAFORM_SOURCE = join(dirname(new URL(import.meta.url).pathname), '..', 'drivers', 'target', 'aws', 'terraform');

const legacyShape = {
  bucket: z.string().min(3).optional(),
  key: z.string().min(1).optional(),
  lockTable: z.string().min(1).optional(),
  region: z.string().min(1).optional(),
  ...stateSealShape,
  keep: z.number().int().positive().default(50),
  mirrors: z.array(stateMirrorConfig).default([]),
};

/** The `state` table of an `aws` target with no `driver`: the S3 backend and the lock table of an old config, and its mirrors. */
const legacyState = z.strictObject(legacyShape).superRefine(checkStateSeal);
export type LegacyAwsState = z.infer<typeof legacyState>;

/**
 * Throws `deploy.state.config` for a key that the table without `driver` does not take, such as
 * `lock` or `accessKeyEnv`: only a state driver reads it, and a silent drop would change the lock.
 */
function refuseDriverKeys(raw: Record<string, unknown>): void {
  const extra = Object.keys(raw).filter((k) => !Object.hasOwn(legacyShape, k));
  if (extra.length === 0) return;
  const named = extra.map((k) => `state.${k}`).join(', ');
  throw new LaunchwrightError(
    'deploy.state.config',
    `${named}: the state table without driver takes only ${Object.keys(legacyShape).join(', ')}. Set state.driver to use a setting of a state driver, and set state.key = "<target>/<mode>/terraform.tfstate" to keep the state key.`,
    { context: { keys: extra } },
  );
}

/** The `state` table of an `aws` target: a state driver, or the S3 backend of an old config. */
export type AwsTargetState = StateConfig | LegacyAwsState;

/** True for a `state` table that names a state driver. */
export function namesStateDriver(state: AwsTargetState): state is StateConfig {
  return 'driver' in state && state.driver !== undefined;
}

export const awsTargetConfig = awsCredentials
  .extend({
    terraformBinary: z.string().min(1).default('terraform'),
    /** The budget of one Terraform call, in milliseconds. */
    terraformTimeoutMs: z.number().int().positive().default(TERRAFORM_TIMEOUT_MS),
    target: z.string().min(1).default('aws'),
    project: z.string().regex(/^[a-z0-9][a-z0-9-]*$/).default('app'),
    /** `fargate`: ECS Fargate behind the shared ALB. `ec2`: one box, the app runs there through compose over SSH. */
    mode: z.enum(['fargate', 'ec2']).default('fargate'),
    /** The project root. The deploy service sets it. */
    root: z.string().min(1).default('.'),
    /** The folder that holds this target's copy of the Terraform roots, relative to `root`. Default `.lw/deploy/<target>`. */
    workDir: z.string().min(1).optional(),
    /** A project Terraform folder that replaces the module's roots. It holds `fargate/`, `ec2/` and `modules/`. */
    terraformSource: z.string().min(1).optional(),
    /**
     * Where the state lives. With no `driver`: the S3 backend with a DynamoDB lock, and `bucket` is
     * required before the first plan. With `driver`: that state driver, as in an `infra` step.
     */
    state: z
      .record(z.string(), z.unknown())
      .prefault({})
      .transform((raw, ctx): AwsTargetState => {
        if (raw.driver === undefined) refuseDriverKeys(raw);
        const r = raw.driver === undefined ? legacyState.safeParse(raw) : stateConfig.safeParse(raw);
        if (r.success) return r.data;
        for (const issue of r.error.issues) ctx.addIssue({ code: 'custom', message: issue.message, path: issue.path });
        return z.NEVER;
      }),
    /** More Terraform variables, for example `desired_count` or `domain`. */
    vars: z.record(z.string(), z.unknown()).default({}),
    /** The ECS wait after apply: `attempts` reads of the service, `intervalMs` apart. */
    wait: z.object({ attempts: z.number().int().positive().default(60), intervalMs: z.number().int().nonnegative().default(10_000) }).prefault({}),
    /** ec2 mode: the SSH host of the box. Default: the `eip` output. A tailnet name works. */
    sshHost: z.string().min(1).optional(),
    services: z.record(z.string(), composeService).default({}),
    /** ec2 mode: with `cloudflareOnly`, the IPv4 ranges also become the Terraform variable `web_ingress_cidrs`. */
    caddy: z.object({ cloudflareOnly: z.boolean().optional(), cloudflareRanges: cloudflareRanges.optional() }).loose().optional(),
  })
  .loose()
  .superRefine(bothKeys);
export type AwsTargetConfig = z.infer<typeof awsTargetConfig>;

/**
 * The Terraform variable `web_ingress_cidrs` of an ec2 target with `caddy.cloudflareOnly`: the
 * IPv4 ranges that Caddy accepts. A security group rule of the root has no IPv6 source, so the
 * IPv6 ranges stay with Caddy. Empty when the target `vars` set the variable.
 */
export function ec2WebIngress(cfg: AwsTargetConfig): Record<string, unknown> {
  if (cfg.caddy?.cloudflareOnly !== true || cfg.vars.web_ingress_cidrs !== undefined) return {};
  const ranges = cfg.caddy.cloudflareRanges;
  if (!ranges) {
    throw new LaunchwrightError('deploy.target.config', `${cfg.target}: caddy.cloudflareOnly needs the ranges of cloudflare-ips.json beside the targets file: run lw deploy cloudflare-ips`, {
      context: { target: cfg.target, key: 'caddy.cloudflareOnly' },
    });
  }
  return { web_ingress_cidrs: ranges.v4 };
}

/**
 * The rollout of an ec2 target logs in over SSH. Throws `deploy.aws.ssh` when the target `vars`
 * give the box no key of user `deploy` or no source range for port 22, and the target names no
 * `sshHost`.
 */
export function checkEc2Ssh(cfg: AwsTargetConfig): void {
  if (cfg.mode !== 'ec2' || cfg.sshHost) return;
  const key = cfg.vars.deploy_ssh_public_key;
  const cidrs = cfg.vars.ssh_cidrs;
  const missing = [...(typeof key === 'string' && key.trim() ? [] : ['deploy_ssh_public_key']), ...(Array.isArray(cidrs) && cidrs.length > 0 ? [] : ['ssh_cidrs'])];
  if (missing.length === 0) return;
  throw new LaunchwrightError(
    'deploy.aws.ssh',
    `${cfg.target}: the rollout cannot log in to the ec2 box: ${missing.join(' and ')} ${missing.length > 1 ? 'are' : 'is'} empty. Set vars.deploy_ssh_public_key (one ssh-ed25519 key line) and vars.ssh_cidrs (the source ranges of port 22), or set sshHost.`,
    { context: { target: cfg.target, missing } },
  );
}
