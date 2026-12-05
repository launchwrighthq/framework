import { z } from '@launchwrighthq/kernel';

const driverMap = z.record(z.string(), z.record(z.string(), z.unknown())).prefault({});

/**
 * One supplier account of a probe. The probe name is `<driver>/<label>`, so a project can watch
 * two accounts of one supplier. Every other key is the driver config of that account.
 */
export const statusAccount = z.looseObject({
  driver: z.string().min(1),
  label: z.string().regex(/^[a-z0-9][a-z0-9_-]*$/, 'use lower case a-z, 0-9, - and _'),
});
export type StatusAccount = z.infer<typeof statusAccount>;

/**
 * Config section `ops`. `status.drivers` names one probe per supplier, `status.accounts` adds one
 * probe per supplier account, and `cost.drivers` names one cost source per supplier: the monitor
 * and the report use every name listed there. `alerts` picks the sink and the dedupe window.
 */
export const opsConfig = z.strictObject({
  status: z
    .strictObject({
      default: z.string().min(1).default('fake'),
      drivers: driverMap,
      accounts: z.array(statusAccount).default([]),
      /** The deadline of one probe. A probe that runs longer reads `ops.status.timeout`. */
      timeoutMs: z.number().int().positive().default(20_000),
      /** The number of probes that run at the same time. */
      concurrency: z.number().int().positive().default(4),
    })
    .prefault({}),
  cost: z.strictObject({ default: z.string().min(1).default('fake'), drivers: driverMap }).prefault({}),
  alerts: z
    .strictObject({
      default: z.string().min(1).default('log'),
      drivers: driverMap,
      /** One delivery per alert key per window, unless the severity rises. Default one hour. */
      windowMs: z.number().int().positive().default(3_600_000),
    })
    .prefault({}),
});
export type OpsConfig = z.infer<typeof opsConfig>;
