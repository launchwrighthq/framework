// Config section `console`.
import { z } from '@launchwrighthq/kernel';

const MODULE_NAME = /^[a-z][a-z0-9-]*$/;

const RELEASE_REFUSED = 'is removed: the release id comes from config section stamp (LW_RELEASE), and the http module sends x-lw-release';

/**
 * - `release`: refused. `me` gives the version and the release id of config section `stamp`.
 * - `environment`: the name on the environment badge. Default: the app env (`local`,
 *   `staging`, `production`).
 * - `modules`: more installed module names. `me` gives the module names of the app bindings
 *   plus these. A module that has no provider yet (for example `auth`) gets its pages this way.
 * - `preferences.maxBytes`: the largest saved preference (a column layout, a dashboard layout), as JSON.
 * - `routes`: moves, turns off or replaces the console routes. `prefix` replaces
 *   the outer `/v1` part (`/admin` gives `/admin/console/me`). `auth` sets the auth methods of the
 *   route group, for example `session`.
 */
export const consoleConfig = z
  .strictObject({
    release: z.never({ error: RELEASE_REFUSED }).optional(),
    environment: z.string().min(1).max(40).optional(),
    modules: z.array(z.string().regex(MODULE_NAME, 'A module name is lower case words joined by "-"')).default([]),
    preferences: z
      .strictObject({ maxBytes: z.number().int().min(256).max(1_048_576).default(16_384) })
      .strict()
      .default({ maxBytes: 16_384 }),
    routes: z
      .strictObject({
        prefix: z.string().optional(),
        disable: z.array(z.string()).optional(),
        replace: z.record(z.string(), z.unknown()).optional(),
        auth: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]).optional(),
      })
      .strict()
      .default({}),
  })
  .strict();

export type ConsoleConfig = z.infer<typeof consoleConfig>;
