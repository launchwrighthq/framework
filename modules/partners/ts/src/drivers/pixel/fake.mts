// The fake pixel driver: it keeps each call and answers from a script, so a test sets what the
// vendor says without HTTP.
import { BaseDriver } from '@launchwrighthq/kernel';
import { type PixelCall, type PixelDriver, type PixelOutcome, PIXEL_SPEC_VERSION } from './contract.mts';

/** What the fake answers: a status (2xx delivers, 429 with `retryAfterMs`), or a fixed outcome. */
export type FakeAnswer = { status: number; retryAfterMs?: number } | PixelOutcome;

export class FakePixel extends BaseDriver implements PixelDriver {
  readonly host = 'pixel.example';
  readonly field: string;
  readonly calls: PixelCall[] = [];
  private readonly script: FakeAnswer[] = [];
  private readonly byEvent = new Map<string, FakeAnswer>();

  constructor(opts: { name?: string; field?: string } = {}) {
    super(opts.name ?? 'fake', PIXEL_SPEC_VERSION, ['test']);
    this.field = opts.field ?? 'event';
  }

  /** Answers the next calls in order. After the script ends, each call delivers with 200. */
  answer(...answers: FakeAnswer[]): this {
    this.script.push(...answers);
    return this;
  }

  /** Answers each call of one event id the same, before the script. */
  answerFor(eventId: string, answer: FakeAnswer): this {
    this.byEvent.set(eventId, answer);
    return this;
  }

  send(call: PixelCall): Promise<PixelOutcome> {
    this.calls.push(call);
    const request = { event: call.vendorEvent, eventId: call.event.eventId, key: call.event.key, test: call.event.test };
    const next = this.byEvent.get(call.event.eventId) ?? this.script.shift() ?? { status: 200 };
    if ('kind' in next) return Promise.resolve(next);
    const response = { headers: {}, body: '' };
    if (next.status >= 200 && next.status < 300) return Promise.resolve({ kind: 'delivered', status: next.status, tookMs: 1, request, response });
    const error = `HTTP ${next.status} from ${this.host}`;
    if (next.status === 429 || next.status >= 500) {
      return Promise.resolve({ kind: 'retry', status: next.status, error, tookMs: 1, request, response, ...(next.retryAfterMs !== undefined ? { retryAfterMs: next.retryAfterMs } : {}) });
    }
    return Promise.resolve({ kind: 'permanent', status: next.status, error, tookMs: 1, request, response });
  }
}
