// The contract suite of the mail driver kind `mail.transport`. The case names are in
// fixtures/contract/transport.cases.json.
import assert from 'node:assert/strict';
import { LaunchwrightError, moduleFixture } from '@launchwrighthq/kernel';
import { defineContract } from '@launchwrighthq/kernel/testing';
import { type MailMessage, type MailTransport, TRANSPORT_CAPABILITIES, TRANSPORT_SPEC_VERSION } from '../drivers/transport/contract.mts';

/** The From address that every driver under the contract has in its config. */
export const CONTRACT_FROM = 'Launchwright <noreply@example.com>';

/** The recipient that a driver under the contract refuses, when its provider or stand-in can refuse one. */
export const CONTRACT_REFUSED = 'refused@example.com';

const BASE: MailMessage = {
  to: 'ada@example.com',
  subject: 'Contract check',
  html: '<p>Hello</p>',
  text: 'Hello',
};

async function rejectsWith(fn: () => Promise<unknown>, code: string): Promise<void> {
  await assert.rejects(fn, (err: unknown) => {
    assert.ok(err instanceof LaunchwrightError, `expected LaunchwrightError ${code}, got ${String(err)}`);
    assert.equal(err.code, code);
    return true;
  });
}

/** Sends with the ability when the driver has it, else expects `mail.capability.missing`. */
async function withAbility(d: MailTransport, cap: string, message: MailMessage): Promise<void> {
  if (d.supports(cap)) {
    const r = await d.send(message);
    assert.ok(r.messageId.length > 0);
  } else {
    await rejectsWith(() => d.send(message), 'mail.capability.missing');
  }
}

/**
 * The contract suite of the `transport` driver kind. The case names are in
 * `fixtures/contract/transport.cases.json`. Each driver under test has `from: CONTRACT_FROM` in its config and accepts
 * every send, except one to `CONTRACT_REFUSED`. A driver that never refuses a recipient accepts that one too.
 */
export const transportContract = defineContract<MailTransport>('mail.transport', TRANSPORT_SPEC_VERSION, [
  {
    name: 'names only known capabilities',
    run(d) {
      for (const cap of d.capabilities) assert.ok((TRANSPORT_CAPABILITIES as readonly string[]).includes(cap), `unknown capability ${cap}`);
    },
  },
  {
    name: 'send gives a message id and the driver name',
    async run(d) {
      const r = await d.send(BASE);
      assert.equal(typeof r.messageId, 'string');
      assert.ok(r.messageId.length > 0);
      assert.ok(!r.messageId.startsWith('<'), 'the message id has no angle brackets');
      assert.equal(r.driver, d.name);
    },
  },
  {
    name: 'two sends give two message ids',
    async run(d) {
      const a = await d.send(BASE);
      const b = await d.send({ ...BASE, subject: 'Contract check 2' });
      assert.notEqual(a.messageId, b.messageId);
    },
  },
  {
    name: 'sends with names, cc, bcc and reply-to',
    async run(d) {
      const r = await d.send({
        ...BASE,
        from: 'Support Team <support@example.com>',
        to: [{ email: 'ada@example.com', name: 'Ada Lovelace' }, 'Grace <grace@example.com>'],
        cc: 'cc@example.com',
        bcc: ['bcc@example.com'],
        replyTo: 'help@example.com',
      });
      assert.ok(r.messageId.length > 0);
    },
  },
  {
    name: 'sends html only and text only',
    async run(d) {
      assert.ok((await d.send({ to: 'ada@example.com', subject: 'HTML', html: '<b>x</b>' })).messageId);
      assert.ok((await d.send({ to: 'ada@example.com', subject: 'Text', text: 'x' })).messageId);
    },
  },
  {
    name: 'refuses a message without recipients or content',
    async run(d) {
      await rejectsWith(() => d.send({ ...BASE, to: [] }), 'mail.message.invalid');
      await rejectsWith(() => d.send({ to: 'ada@example.com', subject: 'Empty' }), 'mail.message.invalid');
      await rejectsWith(() => d.send({ ...BASE, subject: '' }), 'mail.message.invalid');
    },
  },
  {
    name: 'refuses a bad address',
    async run(d) {
      await rejectsWith(() => d.send({ ...BASE, to: 'not-an-address' }), 'mail.message.invalid');
      await rejectsWith(() => d.send({ ...BASE, cc: ['ok@example.com', 'bad@'] }), 'mail.message.invalid');
      await rejectsWith(() => d.send({ ...BASE, from: 'x@example.com\r\nBcc: evil@example.com' }), 'mail.message.invalid');
    },
  },
  {
    name: 'refuses a line break in the subject or a header',
    async run(d) {
      await rejectsWith(() => d.send({ ...BASE, subject: 'Hi\r\nBcc: evil@example.com' }), 'mail.message.invalid');
      if (d.supports('headers')) {
        await rejectsWith(() => d.send({ ...BASE, headers: { 'X-Ref': 'a\nBcc: evil@example.com' } }), 'mail.message.invalid');
        await rejectsWith(() => d.send({ ...BASE, headers: { Bcc: 'evil@example.com' } }), 'mail.message.invalid');
      }
    },
  },
  {
    name: 'sends extra headers when it has the capability headers',
    async run(d) {
      await withAbility(d, 'headers', { ...BASE, headers: { 'X-Entity-Ref-ID': 'order-42' } });
    },
  },
  {
    name: 'sends attachments when it has the capability attachments',
    async run(d) {
      await withAbility(d, 'attachments', {
        ...BASE,
        attachments: [
          { filename: 'note.txt', content: 'hello file', contentType: 'text/plain' },
          { filename: 'data.bin', content: new Uint8Array([0, 1, 2, 255]) },
        ],
      });
    },
  },
  {
    name: 'sends tags when it has the capability tags',
    async run(d) {
      await withAbility(d, 'tags', { ...BASE, tags: { kind: 'welcome', tenant: 't-1' } });
      if (d.supports('tags')) await rejectsWith(() => d.send({ ...BASE, tags: { kind: 'a b' } }), 'mail.message.invalid');
    },
  },
  {
    name: 'a repeated idempotency key gives the first message id',
    async run(d) {
      if (!d.supports('idempotency')) {
        await rejectsWith(() => d.send({ ...BASE, idempotencyKey: 'order-42-confirm' }), 'mail.capability.missing');
        return;
      }
      const a = await d.send({ ...BASE, idempotencyKey: 'order-42-confirm' });
      const b = await d.send({ ...BASE, idempotencyKey: 'order-42-confirm' });
      assert.equal(b.messageId, a.messageId);
      await rejectsWith(() => d.send({ ...BASE, idempotencyKey: 'has space' }), 'mail.message.invalid');
    },
  },
  {
    name: 'a refused recipient is a final refusal that names no address',
    async run(d) {
      const err: unknown = await d.send({ ...BASE, to: CONTRACT_REFUSED }).then(
        () => undefined,
        (e: unknown) => e,
      );
      if (err === undefined) return;
      assert.ok(err instanceof LaunchwrightError, `expected a LaunchwrightError, got ${String(err)}`);
      assert.equal(err.code, 'mail.transport.rejected');
      assert.equal(err.context.reason, 'recipient');
      assert.equal(err.context.retryable, false);
      assert.ok(!`${err.message} ${JSON.stringify(err.context)}`.includes(CONTRACT_REFUSED), 'the error names the address');
    },
  },
], { casesFile: moduleFixture(import.meta.url, 'contract/transport.cases.json') });
