import { BaseDriver } from '@launchwrighthq/kernel';
import { buildEvent } from '../../services/exception.mts';
import { type ErrorContext, ERRORS_SPEC_VERSION, type ErrorTracker } from './contract.mts';

/** Builds the event and drops it. The default when a project has no error tracker. */
export class NoneErrorTracker extends BaseDriver implements ErrorTracker {
  constructor(_cfg: Record<string, unknown> = {}) {
    super('none', ERRORS_SPEC_VERSION, []);
  }

  async capture(error: unknown, context?: ErrorContext): Promise<string> {
    return buildEvent(error, context).event_id;
  }

  async flush(): Promise<void> {
    return undefined;
  }
}
