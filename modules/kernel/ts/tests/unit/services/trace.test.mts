import { describe, expect, it } from 'vitest';
import { jsonLogger } from '../../../src/services/logger.mts';
import { currentTrace, formatTraceparent, parseTraceparent, runWithTrace, startTrace, traceCarrier, traceFromCarrier } from '../../../src/services/trace.mts';

// The example header of the W3C trace context recommendation.
const TRACE_ID = '4bf92f3577b34da6a3ce929d0e0e4736';
const PARENT = `00-${TRACE_ID}-00f067aa0ba902b7-01`;

describe('parseTraceparent', () => {
  it('reads the parts of a valid header', () => {
    expect(parseTraceparent(PARENT)).toEqual({ traceId: TRACE_ID, parentId: '00f067aa0ba902b7', flags: '01' });
  });

  it.each([
    ['an absent header', undefined],
    ['upper case hex', PARENT.toUpperCase()],
    ['an all-zero trace id', `00-${'0'.repeat(32)}-00f067aa0ba902b7-01`],
    ['an all-zero parent id', `00-${TRACE_ID}-${'0'.repeat(16)}-01`],
    ['version ff', `ff-${TRACE_ID}-00f067aa0ba902b7-01`],
    ['a version 00 header with more fields', `${PARENT}-extra`],
  ])('refuses a header that has a defect: %s', (_name, value) => {
    expect(parseTraceparent(value)).toBeUndefined();
  });
});

describe('startTrace', () => {
  it('continues the trace of a valid parent with a new span', () => {
    const t = startTrace({ parent: PARENT, requestId: 'req-1' });
    expect([t.traceId, t.flags, t.requestId]).toEqual([TRACE_ID, '01', 'req-1']);
    expect(t.spanId).toMatch(/^[0-9a-f]{16}$/);
    expect(t.spanId).not.toBe('00f067aa0ba902b7');
  });

  it('starts a new trace and request id for a bad parent and a bad request id', () => {
    const t = startTrace({ parent: 'garbage', requestId: 'has space', newRequestId: true });
    expect(t.traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(t.traceId).not.toBe(TRACE_ID);
    expect(t.requestId).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('runWithTrace', () => {
  it('gives the trace to awaited code and to the log lines', async () => {
    const lines: Array<Record<string, unknown>> = [];
    const log = jsonLogger({ write: (l) => lines.push(JSON.parse(l) as Record<string, unknown>) });
    const t = startTrace({ parent: PARENT, requestId: 'req-2' });
    await runWithTrace(t, async () => {
      await Promise.resolve();
      expect(currentTrace()).toBe(t);
      log.info('inside');
    });
    log.info('outside');
    expect(lines.map((l) => [l.msg, l.requestId, l.traceId])).toEqual([
      ['inside', 'req-2', TRACE_ID],
      ['outside', undefined, undefined],
    ]);
  });
});

describe('traceCarrier', () => {
  it('round-trips a trace through a row carrier as a child span', () => {
    const t = startTrace({ parent: PARENT, requestId: 'req-3' });
    const carrier = traceCarrier(t);
    expect(carrier).toEqual({ traceparent: formatTraceparent(t), request_id: 'req-3' });
    const child = traceFromCarrier(carrier);
    expect([child.traceId, child.requestId]).toEqual([TRACE_ID, 'req-3']);
    expect(parseTraceparent(formatTraceparent(child))?.parentId).not.toBe(t.spanId);
  });

  it('gives null outside a trace and a new trace for a null carrier', () => {
    expect(traceCarrier()).toBeNull();
    expect(traceFromCarrier(null).traceId).toMatch(/^[0-9a-f]{32}$/);
  });
});
