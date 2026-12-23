import { userInfo } from 'node:os';
import { CONFIG, createConfigStore, createContainer, LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it, vi } from 'vitest';
import paymentRelayCommand from '../../../src/commands/payment-relay.command.mts';
import { paymentRelayConfig } from '../../../src/config.mts';
import { PAYMENT_RELAY } from '../../../src/tokens.mts';

const tenantId = 'c65af30e-1e18-4ba8-a528-8de9b28a625d';
const userId = '974207e9-50c0-4af4-b649-10c76452235f';
const registered = { [userInfo().username]: userId };
const store = 'sample';
const preview = 'd'.repeat(64);

function setup(operators: Record<string, string> = registered) {
  const app = createContainer();
  const paymentRelay = {
    installation: 'demo', environment: 'sandbox', operators,
    stores: { [store]: { tenantId, host: 'sample.test', displayName: 'Sample', productDriver: 'catalogue', linkSecret: 'a'.repeat(32) } },
    connections: {}, policy: { version: 1, active: [] },
  };
  const sections = [{ module: 'payment-relay', section: 'paymentRelay', schema: paymentRelayConfig }];
  app.instance(CONFIG, createConfigStore({ paymentRelay }, sections));
  const command = vi.fn(async () => ({ preview, applied: false }));
  app.instance<unknown>(PAYMENT_RELAY, { command });
  const out: string[] = [];
  const err: string[] = [];
  const run = (...args: string[]) => paymentRelayCommand.run(args, {
    app, out: (line) => out.push(line), err: (line) => err.push(line),
  });
  return { run, out, err, command };
}

describe('lw payment-relay', () => {
  it('previews the selected product as the registered operator', async () => {
    const { run, command, out } = setup();
    expect(await run('plans', '--store', store, '--product', 'offer', '--plan', 'monthly', '--connection', 'main')).toBe(0);
    expect(command).toHaveBeenCalledWith(
      { tenantId, userId },
      { action: 'plans', store, product: 'offer', plan: 'monthly', connection: 'main', apply: false },
    );
    expect(out).toEqual([JSON.stringify({ preview, applied: false })]);
  });

  it('forwards a reviewed delivery and its reason', async () => {
    const { run, command } = setup();
    const flags = ['--apply', '--expected', preview, '--reason', 'Retry requested'];
    expect(await run('replay', '--store', store, '--kind', 'delivery', '--id', 'record', ...flags)).toBe(0);
    expect(command).toHaveBeenCalledWith(
      { tenantId, userId },
      { action: 'replay', store, kind: 'delivery', id: 'record', apply: true, expected: preview, reason: 'Retry requested' },
    );
  });

  it.each([
    ['plans', '--store', store],
    ['status', '--store', store, '--actor', userId],
    ['recover', '--store', store, '--id', 'record'],
    ['routes', '--store', store, '--apply'],
    ['routes', '--store', store, '--apply', '--expected', preview],
    ['replay', '--store', store, '--id', 'record', '--kind', 'other'],
  ])('refuses incomplete or invalid arguments to %s', async (...args) => {
    const { run, command } = setup();
    expect(await run(...args)).toBe(2);
    expect(command).not.toHaveBeenCalled();
  });

  it('denies access to unregistered operators', async () => {
    const { run, command, err } = setup({});
    expect(await run('status', '--store', store)).toBe(1);
    expect(command).not.toHaveBeenCalled();
    expect(err).toEqual(['payment-relay.denied']);
  });

  it('prints only a stable error code on failure', async () => {
    const { run, command, out, err } = setup();
    command.mockRejectedValueOnce(new LaunchwrightError('payment-relay.preview_changed', 'Provider details'));
    expect(await run('routes', '--store', store)).toBe(1);
    expect(out).toEqual([]);
    expect(err).toEqual(['payment-relay.preview_changed']);
  });
});
