import assert from 'node:assert/strict';
import { LaunchwrightError, moduleFixture } from '@launchwrighthq/kernel';
import { defineContract } from '@launchwrighthq/kernel/testing';
import {
  CHANNEL_CAPABILITIES,
  CHANNEL_SPEC_VERSION,
  type Channel,
  type ChannelMessage,
  type ChannelRecipient,
  type ChannelResult,
} from '../drivers/channel/contract.mts';

/** A provider answer that a contract case asks for. */
export type ContractAnswer = 'ok' | 'rateLimit' | 'serverError' | 'refused' | 'unreachable';

/** What the suite needs besides the driver. The test attaches it as `contract`. */
export interface ContractHooks {
  /** An address that the driver accepts. */
  address: string;
  /** The user id of the recipient. The in-app channel needs `address === userId`. Default `u-1`. */
  userId?: string;
  /** An address that the driver refuses before any request. Absent: the driver takes any address. */
  badAddress?: string;
  /**
   * Makes the next send meet this provider answer (a recorded fixture). Returns false when the
   * driver cannot meet it (the log driver never fails), and the case then checks nothing.
   */
  next(answer: ContractAnswer): boolean;
  /** The texts of the requests so far (bodies and URLs), to check that a secret or the text is where it belongs. */
  requests?(): string[];
}

/** A channel under the contract suite. */
export type ContractChannel = Channel & { contract: ContractHooks };

let seq = 0;

/** A message for the suite. `id` is a UUID, as a delivery id is. */
export function contractMessage(over: Partial<ChannelMessage> = {}): ChannelMessage {
  seq += 1;
  const hex = seq.toString(16).padStart(12, '0');
  return { id: `00000000-0000-7000-8000-${hex}`, type: 'contract.check', text: 'Contract check', ...over };
}

function recipient(d: ContractChannel, address = d.contract.address): ChannelRecipient {
  return { userId: d.contract.userId ?? 'u-1', tenantId: null, address, locale: 'en' };
}

function isOk(r: ChannelResult): boolean {
  return 'ok' in r && r.ok === true;
}

function reasonOf(r: ChannelResult): string {
  return 'retry' in r ? r.reason : 'permanent' in r ? r.permanent : '';
}

/**
 * The contract suite of the `channel` driver kind. Each driver runs it against
 * recorded provider answers. No case calls a live service.
 */
export const channelContract = defineContract<ContractChannel>('notify.channel', CHANNEL_SPEC_VERSION, [
  {
    name: 'names only known capabilities',
    run(d) {
      for (const cap of d.capabilities) assert.ok((CHANNEL_CAPABILITIES as readonly string[]).includes(cap), `unknown capability ${cap}`);
    },
  },
  {
    name: 'a send that the provider takes gives ok',
    async run(d) {
      d.contract.next('ok');
      const r = await d.send(recipient(d), contractMessage());
      assert.ok(isOk(r), `expected ok, got ${JSON.stringify(r)}`);
    },
  },
  {
    name: 'a full message (title, text, html, action, data) gives ok',
    async run(d) {
      d.contract.next('ok');
      const r = await d.send(
        recipient(d),
        contractMessage({ title: 'Title', text: 'Body line', html: '<b>Body</b> line', action: { label: 'Open', url: 'https://example.com/open' }, data: { k: 1 } }),
      );
      assert.ok(isOk(r), `expected ok, got ${JSON.stringify(r)}`);
    },
  },
  {
    name: 'a message with media gives ok, or notify.channel.media from a channel that cannot show it',
    async run(d) {
      d.contract.next('ok');
      const r = await d.send(recipient(d), contractMessage({ media: { kind: 'photo', url: 'https://example.com/photo.jpg' } }));
      if (d.supports('media')) assert.ok(isOk(r), `expected ok, got ${JSON.stringify(r)}`);
      else assert.deepEqual(r, { permanent: 'notify.channel.media' });
    },
  },
  {
    name: 'only a channel with capability receipts reads receipts, and it gives none for no id',
    async run(d) {
      assert.equal(typeof d.receipts === 'function', d.supports('receipts'), 'capability receipts and receipts() go together');
      const r = await d.receipts?.([]);
      if (r !== undefined) assert.deepEqual(r, { receipts: new Map() });
    },
  },
  {
    name: 'a rate limit gives a retry with a wait of 0 or more, or null',
    async run(d) {
      if (!d.contract.next('rateLimit')) return;
      const r = await d.send(recipient(d), contractMessage());
      assert.ok('retry' in r, `expected retry, got ${JSON.stringify(r)}`);
      assert.ok(r.retry === null || (Number.isFinite(r.retry) && r.retry >= 0));
      if (r.paused === true) assert.notEqual(r.retry, null, 'a retry with paused: true needs its wait');
    },
  },
  {
    name: 'a server error gives a retry',
    async run(d) {
      if (!d.contract.next('serverError')) return;
      const r = await d.send(recipient(d), contractMessage());
      assert.ok('retry' in r, `expected retry, got ${JSON.stringify(r)}`);
    },
  },
  {
    name: 'a refusal gives a permanent result',
    async run(d) {
      if (!d.contract.next('refused')) return;
      const r = await d.send(recipient(d), contractMessage());
      assert.ok('permanent' in r, `expected permanent, got ${JSON.stringify(r)}`);
    },
  },
  {
    name: 'no answer gives a retry and does not throw',
    async run(d) {
      if (!d.contract.next('unreachable')) return;
      const r = await d.send(recipient(d), contractMessage());
      assert.ok('retry' in r, `expected retry, got ${JSON.stringify(r)}`);
    },
  },
  {
    name: 'a bad address throws notify.channel.address before any request',
    async run(d) {
      const bad = d.contract.badAddress;
      if (bad === undefined) return;
      const before = d.contract.requests?.().length ?? 0;
      await assert.rejects(
        () => d.send(recipient(d, bad), contractMessage()),
        (err: unknown) => err instanceof LaunchwrightError && err.code === 'notify.channel.address',
      );
      assert.equal(d.contract.requests?.().length ?? 0, before, 'no request for a bad address');
    },
  },
  {
    name: 'a failure reason holds neither the address nor the text',
    async run(d) {
      if (!d.contract.next('refused')) return;
      const text = 'Secret-text-7f3a';
      const r = await d.send(recipient(d), contractMessage({ text }));
      const reason = reasonOf(r);
      assert.ok(!reason.includes(text), 'the reason holds the text');
      assert.ok(!reason.includes(d.contract.address), 'the reason holds the address');
    },
  },
], { casesFile: moduleFixture(import.meta.url, 'contract/channel.cases.json') });
