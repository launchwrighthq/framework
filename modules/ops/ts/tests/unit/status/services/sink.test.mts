import { describe, expect, it } from 'vitest';
import { type StatusEvent, StatusAlertSink } from '../../../../src/status/index.mts';

const at = new Date('2026-12-13T12:00:00.000Z');

function sink(fail = false): { sink: StatusAlertSink; sent: StatusEvent[] } {
  const sent: StatusEvent[] = [];
  return {
    sent,
    sink: new StatusAlertSink(async (event) => {
      if (fail) throw new Error('queue down');
      sent.push(event);
    }, 'api'),
  };
}

describe('StatusAlertSink', () => {
  it('turns an alert into a firing app event', async () => {
    const s = sink();
    await s.sink.deliver({ key: 'api.payments.webhook', severity: 'critical', message: 'webhook failing\n5 of 5 calls refused', at, suppressed: 3 });
    expect(s.sent).toEqual([
      {
        source: 'app',
        key: 'api.payments.webhook',
        severity: 'critical',
        state: 'firing',
        title: 'webhook failing',
        body: '5 of 5 calls refused',
        labels: { app: 'api', raisedAt: at.toISOString(), suppressed: '3' },
      },
    ]);
  });

  it('turns a resolve into a resolved app event', async () => {
    const s = sink();
    await s.sink.resolve('api.payments.webhook', at);
    expect(s.sent).toMatchObject([{ source: 'app', key: 'api.payments.webhook', state: 'resolved' }]);
  });

  it('rejects with ops.alerts.deliver when the queue refuses', async () => {
    await expect(sink(true).sink.deliver({ key: 'k', severity: 'info', message: 'm', at, suppressed: 0 })).rejects.toMatchObject({
      code: 'ops.alerts.deliver',
      context: { sink: 'status', key: 'k' },
    });
  });
});
