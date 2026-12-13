import { describe, expect, it } from 'vitest';
import { createEdgeApp, refuseWorkerHandlers, workerHandlers, workersEntry, workerTriggers } from '../../../../src/app/index.mts';
import { SIZING } from '../../../support/providers.mts';

const app = () => createEdgeApp({ origin: async () => new Response('origin'), sizing: SIZING });

describe('createEdgeApp Worker handlers', () => {
  it('gives no triggers and only fetch when the app sets no handler', () => {
    const a = app();
    expect(workerTriggers(a)).toEqual({ crons: [], email: false });
    expect(Object.keys(workersEntry(a))).toEqual(['fetch']);
  });

  it('keeps the crons of scheduled and the email handler, and the entry exports both', async () => {
    const seen: string[] = [];
    const a = app()
      .scheduled(async (event, env) => {
        seen.push(`${event.cron} ${String(env.KEY)}`);
      }, { crons: [' * * * * * '] })
      .email(async (message) => {
        seen.push(message.to);
      });
    expect(workerTriggers(a)).toEqual({ crons: ['* * * * *'], email: true });
    const entry = workersEntry(a);
    await entry.scheduled?.({ cron: '* * * * *', scheduledTime: 0 }, { KEY: 'v' });
    await entry.email?.({ from: 'a@x.test', to: 'b@x.test', headers: new Headers(), raw: new Blob([]).stream(), rawSize: 0, setReject: () => undefined });
    expect(seen).toEqual(['* * * * * v', 'b@x.test']);
  });

  it('refuses a cron that is not 5 fields, an empty list and a second handler', () => {
    expect(() => app().scheduled(async () => undefined, { crons: ['* * * *'] })).toThrow(expect.objectContaining({ code: 'edge.app.cron' }));
    expect(() => app().scheduled(async () => undefined, { crons: [] })).toThrow(expect.objectContaining({ code: 'edge.app.cron' }));
    const a = app().scheduled(async () => undefined, { crons: ['0 * * * *'] }).email(async () => undefined);
    expect(() => a.scheduled(async () => undefined, { crons: ['0 * * * *'] })).toThrow(expect.objectContaining({ code: 'edge.app.scheduled' }));
    expect(() => a.email(async () => undefined)).toThrow(expect.objectContaining({ code: 'edge.app.email' }));
  });

  it('refuses the handlers for a target other than workers and names them', () => {
    expect(() => refuseWorkerHandlers(app(), 'fastly')).not.toThrow();
    const a = app().email(async () => undefined);
    expect(() => refuseWorkerHandlers(a, 'bunny')).toThrow(expect.objectContaining({ code: 'edge.build.handlers', context: { target: 'bunny', parts: ['email'] } }));
    expect(workerHandlers({})).toEqual({});
  });
});
