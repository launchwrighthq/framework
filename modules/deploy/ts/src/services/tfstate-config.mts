import { z } from '@launchwrighthq/kernel';
import type { TfStateDriver } from '../drivers/tfstate/contract.mts';
import { AwsStateDriver } from '../drivers/tfstate/aws.mts';
import { DigitaloceanStateDriver } from '../drivers/tfstate/digitalocean.mts';
import { FakeStateDriver } from '../drivers/tfstate/fake.mts';
import { HcpStateDriver } from '../drivers/tfstate/hcp.mts';
import { LocalStateDriver } from '../drivers/tfstate/local.mts';
import { S3StateDriver } from '../drivers/tfstate/s3.mts';
import { envKeyName, type StateDriverOptions } from './tfstate-settings.mts';

export { stateKey } from './tfstate-settings.mts';

export const STATE_DRIVERS = ['aws', 's3', 'digitalocean', 'hcp', 'local', 'fake'] as const;

/** One mirror. The mirror drivers check the settings besides `name`, `driver` and `required`. */
export const stateMirrorConfig = z.looseObject({
  name: z.string().min(1),
  driver: z.string().min(1),
  /** A failed write of a required mirror fails the step. Others warn. */
  required: z.boolean().default(false),
});

/**
 * The `state` table of an `aws` target and of an `infra` step entry. The settings of the primary
 * sit beside `driver`, and the driver checks them: an unknown setting throws `deploy.state.config`.
 */
export const stateConfig = z
  .looseObject({
    driver: z.enum(STATE_DRIVERS),
    /** The state key of a lone root. With two or more roots, each root gets `/<root>` before the extension. */
    key: z.string().min(1).optional(),
    /** The project name of the default key and workspace. Default: the project name of the deploy config. */
    project: z.string().min(1).optional(),
    /** The run env key of the 32-byte seal key of mirror copies, in base64. */
    sealKey: envKeyName.default('TFSTATE_SEAL_KEY'),
    /** The copies of each root that an object store mirror keeps. */
    keep: z.number().int().positive().default(50),
    mirrors: z.array(stateMirrorConfig).default([]),
  })
  .superRefine((s, ctx) => {
    const names = s.mirrors.map((m) => m.name);
    names.forEach((n, i) => {
      if (names.indexOf(n) !== i) ctx.addIssue({ code: 'custom', message: `two mirrors share the name ${n}`, path: ['mirrors', i, 'name'] });
    });
  });
export type StateConfig = z.infer<typeof stateConfig>;

/** The keys of the `state` table that are not settings of the primary. */
const TABLE_KEYS = new Set(['driver', 'sealKey', 'keep', 'mirrors']);
/** A file driver names no key and no workspace, so `project` means nothing to it. */
const FILE_DRIVERS = new Set(['local', 'fake']);

/** The primary store of a `state` table. A bad driver setting throws `deploy.state.config`. */
export function stateDriverFor(cfg: StateConfig, opts: StateDriverOptions & { projectRoot: string }): TfStateDriver {
  const skip = (k: string): boolean => TABLE_KEYS.has(k) || (k === 'project' && FILE_DRIVERS.has(cfg.driver));
  const settings = Object.fromEntries(Object.entries(cfg).filter(([k, v]) => !skip(k) && v !== undefined));
  switch (cfg.driver) {
    case 'aws':
      return new AwsStateDriver(settings, opts);
    case 's3':
      return new S3StateDriver(settings, opts);
    case 'digitalocean':
      return new DigitaloceanStateDriver(settings, opts);
    case 'hcp':
      return new HcpStateDriver(settings, opts);
    case 'local':
      return new LocalStateDriver(settings, opts);
    case 'fake':
      return new FakeStateDriver(settings, opts);
  }
}
