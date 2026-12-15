// The local interfaces of the optional peers of auth. The typecheck assigns each
// real peer module to its interface, so a peer change that breaks auth fails the gate.
import { describe, expect, it } from 'vitest';
import type { MailPeer, NotifyPeer, QueuePeer, TelegramMiniAppPeer } from '../../../src/services/peers.mts';

describe('the optional peer interfaces of auth', () => {
  it('matches the real mail module with MailPeer', async () => {
    const mail: MailPeer = await import('@launchwrighthq/mail');
    expect(typeof mail.MAIL).toBe('object');
  });

  it('matches the real queue module with QueuePeer', async () => {
    const queue: QueuePeer = await import('@launchwrighthq/queue');
    expect([typeof queue.schedule, typeof queue.writeOutbox, typeof queue.OUTBOX, typeof queue.QUEUE]).toEqual(['function', 'function', 'object', 'object']);
  });

  it('matches the real notify module with NotifyPeer', async () => {
    const notify: NotifyPeer = await import('@launchwrighthq/notify');
    expect([typeof notify.combineResolvers, typeof notify.RECIPIENTS, typeof notify.NOTIFY_ACCOUNTS]).toEqual(['function', 'object', 'object']);
  });

  it('matches the real telegram miniapp module with TelegramMiniAppPeer', async () => {
    const miniapp: TelegramMiniAppPeer = await import('@launchwrighthq/telegram/miniapp');
    expect([typeof miniapp.verifyInitData, typeof miniapp.MINIAPP_BOTS]).toEqual(['function', 'object']);
  });
});
