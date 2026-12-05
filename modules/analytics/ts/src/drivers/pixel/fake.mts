import { BaseDriver, z } from '@launchwrighthq/kernel';
import { checkEvent, compact, hashed, networkName, normalEmail, phoneDigits, statusOutcome } from '../../services/pixel-wire.mts';
import { type AdPixelDriver, PIXEL_SPEC_VERSION, type PixelEvent, type PixelRequest, type PixelResult } from './contract.mts';

/** Config of the `fake` driver. */
export const fakePixelConfig = z.strictObject({
  names: z.record(z.string(), z.string().min(1)).default({}),
  /** HTTP statuses by event id, for tests of failures. Other event ids give 200. */
  statuses: z.record(z.string(), z.number().int().min(100).max(599)).default({}),
});

/**
 * A pixel for tests. It sends nothing. `sent` keeps every prepared request in order, and
 * `statuses` decides the answer for an event id: 429 and 5xx give `retry`, other errors do not.
 */
export class FakePixelDriver extends BaseDriver implements AdPixelDriver {
  readonly sent: Array<{ event: PixelEvent; request: PixelRequest }> = [];
  private readonly config: z.infer<typeof fakePixelConfig>;

  constructor(cfg: Record<string, unknown> = {}) {
    super('fake', PIXEL_SPEC_VERSION, ['test-events', 'user-data']);
    this.config = fakePixelConfig.parse(cfg);
  }

  prepare(e: PixelEvent): PixelRequest {
    checkEvent(this.name, e);
    const u = e.user;
    const body = compact({
      event: networkName(this.config.names, e.name),
      event_id: e.eventId,
      at: e.at.toISOString(),
      email: hashed(normalEmail(u.email)),
      phone: hashed(phoneDigits(u.phone)),
      external_id: hashed(u.externalId),
      value: e.value,
      currency: e.currency,
    });
    return { method: 'POST', url: 'https://fake-pixel.invalid/events', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
  }

  async send(e: PixelEvent): Promise<PixelResult> {
    const request = this.prepare(e);
    this.sent.push({ event: e, request });
    const status = Object.hasOwn(this.config.statuses, e.eventId) ? (this.config.statuses[e.eventId] as number) : 200;
    const outcome = statusOutcome(status);
    return {
      driver: this.name,
      eventId: e.eventId,
      ...outcome,
      status,
      ...(outcome.ok ? {} : { error: `http ${status} from fake-pixel.invalid` }),
    };
  }
}
