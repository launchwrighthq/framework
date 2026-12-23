import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { badAddress } from '../../services/http.mts';
import { CHANNEL_CAPABILITIES, CHANNEL_SPEC_VERSION, type Channel, type ChannelLimits, type ChannelMessage, type ChannelRecipient, type ChannelResult, type ReceiptsResult, refuseMedia } from './contract.mts';

/** Config of the `fake` channel. */
export const fakeChannelConfig = z.strictObject({
  /** The capabilities to claim. Default: all of them. */
  capabilities: z.array(z.enum(CHANNEL_CAPABILITIES as [string, ...string[]])).optional(),
  /** The send rate to claim, for a test of the campaign spacing. Absent: no rate. */
  perSecond: z.number().positive().optional(),
});

/** One message that the fake channel took. */
export interface FakeDelivery {
  recipient: ChannelRecipient;
  message: ChannelMessage;
  result: ChannelResult;
}

/**
 * Keeps every send in memory, in `sent`. Each send gives `{ ok: true }`, or the next result of
 * `respond(...)`. An address that starts with `invalid` throws `notify.channel.address`. A
 * fake under another name (for example `telegram` in a test) takes that name.
 */
export class FakeChannel extends BaseDriver implements Channel {
  readonly sent: FakeDelivery[] = [];
  readonly limits?: ChannelLimits;
  private readonly answers: ChannelResult[] = [];

  constructor(cfg: Record<string, unknown> = {}, name = 'fake') {
    const config = fakeChannelConfig.parse(cfg);
    super(name, CHANNEL_SPEC_VERSION, config.capabilities ?? [...CHANNEL_CAPABILITIES]);
    if (config.perSecond !== undefined) this.limits = { perSecond: config.perSecond };
  }

  async send(recipient: ChannelRecipient, message: ChannelMessage): Promise<ChannelResult> {
    if (recipient.address.startsWith('invalid')) badAddress(this.name, 'valid');
    const refused = refuseMedia(this, message);
    if (refused !== undefined) return refused;
    const result = this.answers.shift() ?? { ok: true, id: `fake-${this.sent.length + 1}` };
    this.sent.push({ recipient: { ...recipient }, message: structuredClone(message), result });
    return result;
  }

  /** Every message has a good receipt. */
  async receipts(ids: readonly string[]): Promise<ReceiptsResult> {
    return { receipts: new Map(ids.map((id) => [id, { ok: true }])) };
  }

  /** The next sends give these results, in order. */
  respond(...results: ChannelResult[]): this {
    this.answers.push(...results);
    return this;
  }

  /** The sends that gave `{ ok: true }`. */
  delivered(): FakeDelivery[] {
    return this.sent.filter((d) => 'ok' in d.result);
  }

  /** The last send, or throws when there was none. */
  last(): FakeDelivery {
    const last = this.sent.at(-1);
    if (!last) throw new LaunchwrightError('notify.fake.empty', `The fake channel "${this.name}" has sent nothing.`);
    return last;
  }

  clear(): void {
    this.sent.length = 0;
    this.answers.length = 0;
  }
}
