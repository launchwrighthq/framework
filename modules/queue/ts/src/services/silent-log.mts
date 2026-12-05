import type { Logger } from '@launchwrighthq/kernel';

/** The logger of a queue part that the caller gave none. */
export const silentLog: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silentLog,
};
