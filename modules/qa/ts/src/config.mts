// Config section `qa`: the QA library's own schema and the keys of the framework adapter.
import { z } from '@launchwrighthq/kernel';
import { qaConfig as libraryQaConfig } from '@launchwrighthq/qa-engine';

export { type LegConfig, qaConfigOf, withAppPaths } from '@launchwrighthq/qa-engine';

/** The longest wait of `POST /__qa/session` for the session route: the default of `qa.sessionCheckTimeoutMs`. */
export const CHECK_TIMEOUT_MS = 10_000;

export const qaConfig = libraryQaConfig.extend({
  /** The longest wait of `POST /__qa/session` for the session route, in milliseconds. */
  sessionCheckTimeoutMs: z.number().int().positive().default(CHECK_TIMEOUT_MS),
});
export type QaConfig = z.infer<typeof qaConfig>;
