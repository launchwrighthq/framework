import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import { DEFAULT_DOCUMENT_PATH } from './services/document.mts';
import { CHANNEL_PATTERN } from './services/listener.mts';
import { scopeOrder } from './services/scopes.mts';
import { DEFAULT_CHANNEL, DEFAULT_REFRESH_MS } from './services/service.mts';

/**
 * Config section `config` (the static settings of the dynamic config module).
 * - `refreshMs`: the interval refresh. 0 turns it off. Default 30000.
 * - `listen`: true opens `LISTEN <channel>` on Postgres. PGlite never listens. Default true.
 * - `channel`: the NOTIFY channel. Default `lw_config`.
 * - `machineId`: the id that machine rows match. Default the host name.
 * - `environment`: the id that `environment` rows match. Default the environment name of the run.
 * - `scopes`: the custom scopes, for example `['account', 'group']`. Default none.
 * - `precedence`: the read order of the scopes, first one first. Default machine, `scopes`, tenant, environment, global.
 * - `pythonKeys`: the Python modules whose `config_key` entries join the config document.
 * - `pythonPath`: folders, relative to the project root, that the Python key export imports from.
 * - `document`: the config document, relative to the project root. `lw config export` writes it,
 *   and with `pythonKeys` the provider and `lw config` read the Python keys from it. Default `contracts/config.json`.
 */
export const configSection = z
  .strictObject({
    refreshMs: z.number().int().min(0).default(DEFAULT_REFRESH_MS),
    listen: z.boolean().default(true),
    channel: z.string().regex(CHANNEL_PATTERN).default(DEFAULT_CHANNEL),
    machineId: z.string().min(1).optional(),
    environment: z.string().min(1).optional(),
    scopes: z.array(z.string()).default([]),
    precedence: z.array(z.string()).optional(),
    pythonKeys: z.array(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/)).default([]),
    pythonPath: z.array(z.string().min(1)).default([]),
    document: z.string().min(1).default(DEFAULT_DOCUMENT_PATH),
    /** Python only: the physical override table of a Python reader. */
    table: z.string().min(1).optional(),
    /** Python only: the physical audit table of a Python reader. */
    auditTable: z.string().min(1).optional(),
    /** Python only: the interval in seconds. It wins over `refreshMs` when set. */
    refreshSeconds: z.number().min(0).optional(),
  })
  .superRefine((section, ctx) => {
    try {
      scopeOrder(section.scopes, section.precedence);
    } catch (error) {
      if (!(error instanceof LaunchwrightError)) throw error;
      ctx.addIssue({ code: 'custom', path: [section.precedence === undefined ? 'scopes' : 'precedence'], message: error.message });
    }
  });
export type ConfigSectionConfig = z.infer<typeof configSection>;
