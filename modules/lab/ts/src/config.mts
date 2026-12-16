import { z } from '@launchwrighthq/kernel';
import { SLUG_RE } from './services/names.mts';

const device = z.strictObject({
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  scale: z.number().positive(),
});
export type LabDevice = z.infer<typeof device>;

/** The devices of every project. `lab.devices` adds devices and replaces one of the same name. */
export const DEFAULT_DEVICES: Readonly<Record<string, LabDevice>> = {
  phone: { width: 390, height: 844, scale: 3 },
  tablet: { width: 820, height: 1180, scale: 2 },
  desktop: { width: 1440, height: 900, scale: 1 },
};

/**
 * Config section `lab`.
 * - `serve`: the repository paths that the Lab server serves under `/lab/files/`. A `*` matches
 *   one path segment.
 * - `maxFileBytes`: the largest tracked file in `lab/`.
 * - `judgeProfile`: the `llm` profile of the `judge` scorer.
 * - `client`: the Vite config of the project's client, for the live frames of a `ui` experiment.
 * - `port`: the port of `lw lab open`.
 * - `bodyMaxBytes`: the largest request body that the Lab server takes.
 * - `apps`: more Vite configs whose kit renders stories in the Kit section, after `client`.
 * - `kit.css`: project CSS files that every Kit frame loads after the theme.
 */
/** The largest request body of the Lab server: the default of key `bodyMaxBytes`. */
export const BODY_LIMIT = 1_000_000;

export const labConfig = z.strictObject({
  devices: z.record(z.string().regex(SLUG_RE), device).default({}),
  serve: z.array(z.string().min(1)).default(['lab/', 'apps/*/src/', 'brand/', 'docs/specs/', 'node_modules/@fontsource*/']),
  maxFileBytes: z.number().int().positive().default(5_000_000),
  judgeProfile: z.string().min(1).optional(),
  client: z.string().min(1).default('apps/client/vite.config.ts'),
  port: z.number().int().min(1).max(65_535).default(4801),
  bodyMaxBytes: z.number().int().positive().default(BODY_LIMIT),
  apps: z.array(z.string().min(1)).default(['apps/console/vite.config.ts']),
  kit: z.strictObject({ css: z.array(z.string().min(1)).default([]) }).default({ css: [] }),
});
export type LabConfig = z.infer<typeof labConfig>;

/** The default devices with the devices of `cfg` over them, by name. */
export function labDevices(cfg: Pick<LabConfig, 'devices'>): Record<string, LabDevice> {
  return { ...DEFAULT_DEVICES, ...cfg.devices };
}

/** The Vite configs of the apps that render stories: `client` first, then each other app of `apps`. */
export function appConfigs(config: Pick<LabConfig, 'client' | 'apps'>): string[] {
  return [config.client, ...config.apps.filter((app) => app !== config.client)];
}
