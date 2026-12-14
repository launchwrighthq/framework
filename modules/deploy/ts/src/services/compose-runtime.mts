// The runtime keys of a compose service that the app services and Caddy share: the healthcheck,
// the resource limits, the restart policy, the stop grace period, the log driver and `depends_on`.
import { isIP } from 'node:net';
import { z } from '@launchwrighthq/kernel';

/** How a container joins a network of the target's `networks` table. */
export const networkJoin = z.strictObject({
  /** A fixed IPv4 address in the subnet of the network. */
  ipv4Address: z.string().refine((ip) => isIP(ip) === 4, 'must be an IPv4 address').optional(),
  /** `gw_priority`: the network with the highest value holds the default route of the container. */
  gwPriority: z.number().int().optional(),
});
export type NetworkJoin = z.infer<typeof networkJoin>;

/** The `networks` of a container in Compose form: each name with its fixed address and gateway priority, if any. */
export function networksKeys(networks: Record<string, NetworkJoin>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(networks).map(([name, n]) => [name, { ...(n.ipv4Address === undefined ? {} : { ipv4_address: n.ipv4Address }), ...(n.gwPriority === undefined ? {} : { gw_priority: n.gwPriority }) }]),
  );
}

/** A Compose duration: `15s`, `1m30s`, `500ms`. */
const duration = z.string().regex(/^(\d+(\.\d+)?(ns|us|ms|s|m|h))+$/, 'must be a Compose duration such as 15s or 1m30s');

/** The Compose `healthcheck` of a container. Docker runs `test` inside the container. */
export const healthcheckSettings = z.strictObject({
  /** The command: an argv list that starts with `CMD` or `CMD-SHELL`, or one shell line. */
  test: z.union([z.string().min(1), z.array(z.string()).min(1)]),
  interval: duration.optional(),
  timeout: duration.optional(),
  retries: z.number().int().min(1).optional(),
  /** The time a container gets to start before a failure counts. Rendered as `start_period`. */
  startPeriod: duration.optional(),
});

/** The limits of a container: `deploy.resources.limits` of the Compose file. */
export const limitSettings = z.strictObject({
  /** CPUs, such as `1.5`. */
  cpus: z.union([z.string().regex(/^\d+(\.\d+)?$/), z.number().positive()]).optional(),
  /** Memory, such as `256m` or `1g`. */
  memory: z.string().regex(/^\d+[bkmg]?$/i, 'must be a size such as 256m or 1g').optional(),
});

/** A log driver and its options: the `logging` key of the Compose file. */
export const loggingSettings = z.strictObject({
  driver: z.string().min(1),
  options: z.record(z.string(), z.string()).default({}),
});

/** One `depends_on` entry of the long form. */
export const dependency = z.strictObject({
  condition: z.enum(['service_started', 'service_healthy', 'service_completed_successfully']).default('service_started'),
  /** `false`: Compose starts this service even when the other one is absent or fails. */
  required: z.boolean().default(true),
});

/** The fields that a service and Caddy share. Each one is absent from the Compose file until it is set. */
export const runtimeShape = {
  /** The Compose `healthcheck`. Docker marks the container `healthy` or `unhealthy`, and the health gate waits for `healthy`. */
  healthcheck: healthcheckSettings.optional(),
  /** CPU and memory limits (`deploy.resources.limits`). */
  limits: limitSettings.optional(),
  /** The restart policy. Default `unless-stopped`. */
  restart: z.enum(['no', 'always', 'on-failure', 'unless-stopped']).optional(),
  /** The time Docker waits after SIGTERM before SIGKILL, such as `60s`. */
  stopGracePeriod: duration.optional(),
  /** The log driver and its options, such as `local` with `max-size`. */
  logging: loggingSettings.optional(),
  /** Services that start first, by name: an app service, an extra service or `caddy`. */
  dependsOn: z.record(z.string().min(1), dependency).default({}),
};

export type RuntimeSettings = z.infer<z.ZodObject<typeof runtimeShape>>;

function healthcheckOf(h: z.infer<typeof healthcheckSettings>): Record<string, unknown> {
  return {
    test: h.test,
    ...(h.interval === undefined ? {} : { interval: h.interval }),
    ...(h.timeout === undefined ? {} : { timeout: h.timeout }),
    ...(h.retries === undefined ? {} : { retries: h.retries }),
    ...(h.startPeriod === undefined ? {} : { start_period: h.startPeriod }),
  };
}

/** The Compose keys of the runtime fields that are set. `restart` is always present. */
export function runtimeKeys(r: RuntimeSettings): Record<string, unknown> {
  const limits = r.limits === undefined ? [] : Object.entries(r.limits).map(([k, v]) => [k, String(v)] as const);
  return {
    restart: r.restart ?? 'unless-stopped',
    ...(r.healthcheck === undefined ? {} : { healthcheck: healthcheckOf(r.healthcheck) }),
    ...(limits.length === 0 ? {} : { deploy: { resources: { limits: Object.fromEntries(limits) } } }),
    ...(r.stopGracePeriod === undefined ? {} : { stop_grace_period: r.stopGracePeriod }),
    ...(r.logging === undefined ? {} : { logging: { driver: r.logging.driver, ...(Object.keys(r.logging.options).length === 0 ? {} : { options: r.logging.options }) } }),
  };
}

/** `depends_on` in the long form, or an empty object when the service waits for none. */
export function dependsOnKeys(dependsOn: RuntimeSettings['dependsOn']): Record<string, unknown> {
  const entries = Object.entries(dependsOn);
  if (entries.length === 0) return {};
  return { depends_on: Object.fromEntries(entries.map(([name, d]) => [name, { condition: d.condition, ...(d.required ? {} : { required: false }) }])) };
}
