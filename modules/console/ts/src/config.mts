// Config section `console`.
import { z } from '@launchwrighthq/kernel';

const MODULE_NAME = /^[a-z][a-z0-9-]*$/;

/** The largest saved result of an effect that an operator confirms, in bytes of JSON. */
const RESULT_MAX_BYTES = 64 * 1024;

/** An audit action: dotted lower-case words, for example `config.set`. */
const AUDIT_ACTION = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/;
const AUDIT_ACTION_MESSAGE = 'An audit action is dotted lower-case words, for example config.set';

const RELEASE_REFUSED = 'is removed: the release id comes from config section stamp (LW_RELEASE), and the http module sends x-lw-release';

/**
 * - `release`: refused. `me` gives the version and the release id of config section `stamp`.
 * - `environment`: the name on the environment badge. Default: the app env (`local`,
 *   `staging`, `production`).
 * - `modules`: more installed module names. `me` gives the module names of the app bindings
 *   plus these. A module that has no provider yet (for example `auth`) gets its pages this way.
 * - `preferences.maxBytes`: the largest saved preference (a column layout, a dashboard layout), as JSON.
 * - `queue.resultMaxBytes`: the largest result that an operator saves with a confirmed effect, as JSON.
 * - `settings.auditActions`: the audit actions of a settings change and a settings reset.
 * - `host`: the host of the operator console. A console kind may not take it as its own host.
 * - `routes`: moves, turns off or replaces the console routes. `prefix` replaces
 *   the outer `/v1` part (`/admin` gives `/admin/console/me`). `auth` sets the auth methods of the
 *   route group, for example `session`.
 */
export const consoleConfig = z
  .strictObject({
    release: z.never({ error: RELEASE_REFUSED }).optional(),
    environment: z.string().min(1).max(40).optional(),
    host: z.string().min(1).regex(/^[^/\s]+$/, 'A host name such as console.example.com, with no scheme and no path').optional(),
    modules: z.array(z.string().regex(MODULE_NAME, 'A module name is lower case words joined by "-"')).default([]),
    preferences: z
      .strictObject({ maxBytes: z.number().int().min(256).max(1_048_576).default(16_384) })
      .strict()
      .default({ maxBytes: 16_384 }),
    queue: z
      .strictObject({ resultMaxBytes: z.number().int().min(2).default(RESULT_MAX_BYTES) })
      .prefault({}),
    settings: z
      .strictObject({
        auditActions: z
          .strictObject({
            set: z.string().regex(AUDIT_ACTION, AUDIT_ACTION_MESSAGE).default('console.settings.set'),
            reset: z.string().regex(AUDIT_ACTION, AUDIT_ACTION_MESSAGE).default('console.settings.reset'),
          })
          .prefault({}),
      })
      .prefault({}),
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
