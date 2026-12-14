import { createContainer, jsonLogger } from '@launchwrighthq/kernel';
import { parsePayload, standaloneContext } from '@launchwrighthq/queue';
import { describe, expect, it } from 'vitest';
import { OPS_STATUS_ROUTER, type StatusEvent, type StatusEventSink, statusEventJob } from '../../../../src/status/index.mts';

const silent = jsonLogger({ write: () => undefined });

/** A router that keeps each event and delivers it to one chat. */
function recordingRouter(): StatusEventSink & { routed: StatusEvent[] } {
  const routed: StatusEvent[] = [];
  const route = async (event: StatusEvent) => {
    routed.push(event);
    return { eventId: 'e1', delivered: ['-1001'], dropped: false, muted: false, held: false, duplicate: false };
  };
  return { routed, route, routeMany: (events) => Promise.all(events.map(route)) };
}

describe('statusEventJob', () => {
  it('routes the payload through OPS_STATUS_ROUTER', async () => {
    const router = recordingRouter();
    const container = createContainer();
    container.instance(OPS_STATUS_ROUTER, router);
    const event: StatusEvent = { source: 'app', key: 'api.webhook', severity: 'critical', state: 'firing', title: 'webhook failing' };
    const ctx = standaloneContext({ id: 'j1', kind: statusEventJob.kind, attempts: 1, maxAttempts: 5, tenantId: null, container, log: silent });
    await statusEventJob.handle(parsePayload(statusEventJob, event), ctx);
    expect(router.routed).toEqual([event]);
  });

  it('refuses a payload that is not a status event', () => {
    expect(() => parsePayload(statusEventJob, { source: 'app', key: 'k', severity: 'page', state: 'firing', title: 't' })).toThrow(
      expect.objectContaining({ code: 'queue.payload.invalid' }),
    );
  });
});
