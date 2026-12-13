import { z } from '@launchwrighthq/kernel';

const driverMap = z.record(z.string(), z.record(z.string(), z.unknown())).prefault({});

/** How often a probe runs when its config sets no `intervalMs`: 15 minutes. */
export const PROBE_INTERVAL_MS = 900_000;
/** The shortest `intervalMs` of a probe: 5 minutes. */
export const MIN_PROBE_INTERVAL_MS = 300_000;

/** The probe keys that the status app reads. The manager strips them before the driver schema. */
export const PROBE_PLAN_KEYS = ['warnBelow', 'criticalBelow', 'intervalMs'] as const;

/**
 * The keys of one probe, in `ops.status.drivers` and `ops.status.accounts`, that the status app
 * reads. `warnBelow` and `criticalBelow` are balance floors in major units. `minBalance` is the
 * older name of `warnBelow`, and the driver reads it too. Every other key is driver config.
 */
const probePlanShape = {
  warnBelow: z.number().nonnegative().optional(),
  criticalBelow: z.number().nonnegative().optional(),
  intervalMs: z.number().int().min(MIN_PROBE_INTERVAL_MS).optional(),
};

const numberAt = (cfg: Record<string, unknown>, key: string): number | undefined => (typeof cfg[key] === 'number' ? (cfg[key] as number) : undefined);

/** The issue of a critical floor above the warn floor (`warnBelow`, else `minBalance`). */
function floorIssue(cfg: Record<string, unknown>, ctx: z.RefinementCtx<Record<string, unknown>>): void {
  const warn = numberAt(cfg, 'warnBelow') ?? numberAt(cfg, 'minBalance');
  const critical = numberAt(cfg, 'criticalBelow');
  if (warn !== undefined && critical !== undefined && critical > warn) {
    ctx.addIssue({ code: 'custom', path: ['criticalBelow'], message: `criticalBelow (${critical}) is above warnBelow (${warn})` });
  }
}

const probePlan = z.object(probePlanShape);

/** One entry of `ops.status.drivers`: driver config, with the plan keys checked here. */
const probeEntry = z.record(z.string(), z.unknown()).superRefine((cfg, ctx) => {
  const plan = probePlan.safeParse(cfg);
  if (!plan.success) {
    for (const issue of plan.error.issues) ctx.addIssue({ code: 'custom', path: issue.path, message: issue.message });
    return;
  }
  floorIssue(cfg, ctx);
});

/** What the status app reads of one probe: its two balance floors and its interval. */
export interface ProbePlan {
  warnBelow?: number;
  criticalBelow?: number;
  intervalMs: number;
  /** The config sets `warnBelow` itself, so the floors replace the floor of the driver. */
  ownFloor: boolean;
}

/** The plan of a probe with no config: no floors, the default interval. */
export const DEFAULT_PROBE_PLAN: ProbePlan = { intervalMs: PROBE_INTERVAL_MS, ownFloor: false };

/** Splits one probe config into the driver config (no plan keys) and the plan of the status app. */
export function splitProbeConfig(cfg: Record<string, unknown>): { driver: Record<string, unknown>; plan: ProbePlan } {
  const num = (k: string): number | undefined => numberAt(cfg, k);
  const driver = Object.fromEntries(Object.entries(cfg).filter(([k]) => !(PROBE_PLAN_KEYS as readonly string[]).includes(k)));
  const warnBelow = num('warnBelow') ?? num('minBalance');
  const criticalBelow = num('criticalBelow');
  const plan: ProbePlan = {
    ...(warnBelow === undefined ? {} : { warnBelow }),
    ...(criticalBelow === undefined ? {} : { criticalBelow }),
    intervalMs: num('intervalMs') ?? PROBE_INTERVAL_MS,
    ownFloor: num('warnBelow') !== undefined,
  };
  return { driver, plan };
}

/**
 * One supplier account of a probe. The probe name is `<driver>/<label>`, so a project can watch
 * two accounts of one supplier. The plan keys set its floors and interval. Every other key is the
 * driver config of that account.
 */
export const statusAccount = z
  .looseObject({
    driver: z.string().min(1),
    label: z.string().regex(/^[a-z0-9][a-z0-9_-]*$/, 'use lower case a-z, 0-9, - and _'),
    ...probePlanShape,
  })
  .superRefine((a, ctx) => floorIssue(a, ctx));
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
      drivers: z.record(z.string(), probeEntry).prefault({}),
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
