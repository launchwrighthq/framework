import { ClientApiError } from '@launchwrighthq/client';
import { describe, expect, it } from 'vitest';
import { EVENTS_PATH, fetchRecorder, type ModalEventRequest } from '../../../../src/core/index.mts';

const EVENT: ModalEventRequest = { event: 'closed', showId: '00000000-0000-4000-8000-000000000001', modal: 'welcome', surface: 'web', outcome: 'close' };

describe('fetchRecorder', () => {
  it('posts the event as JSON with keepalive to the record route', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const record = fetchRecorder({
      fetch: async (url, init) => {
        calls.push({ url, init });
        return Response.json({ recorded: true });
      },
    });
    await record(EVENT, { keepalive: true });
    expect(calls.map((c) => [c.url, c.init.method, c.init.keepalive, JSON.parse(String(c.init.body))])).toEqual([[EVENTS_PATH, 'POST', true, EVENT]]);
  });

  it('rejects with the client error of an answer that is not 2xx', async () => {
    const record = fetchRecorder({ fetch: async () => Response.json({ error: { code: 'modals.rate.limited', message: 'Too many' } }, { status: 429 }) });
    const err = await record(EVENT, { keepalive: false }).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err instanceof ClientApiError ? [err.status, err.code] : err).toEqual([429, 'modals.rate.limited']);
  });
});
