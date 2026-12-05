import { describe, expect, it } from 'vitest';
import { createApp, defineEvent, jsonLogger, LaunchwrightError, token } from '../../src/index.mts';

const UserCreated = defineEvent<{ id: string }>('user.created');
const silent = jsonLogger({ write: () => undefined });

describe('EventBus', () => {
  it('delivers a payload to every handler in order', async () => {
    const app = createApp({ providers: [], config: {}, logger: silent });
    const seen: string[] = [];
    app.events.on(UserCreated, (p) => void seen.push(`a:${p.id}`));
    app.events.on(UserCreated, async (p) => void seen.push(`b:${p.id}`));
    await app.events.emit(UserCreated, { id: 'u1' });
    expect(seen).toEqual(['a:u1', 'b:u1']);
    expect(UserCreated.name).toBe('user.created');
  });

  it('stops delivery after unsubscribe', async () => {
    const app = createApp({ providers: [], config: {}, logger: silent });
    let count = 0;
    const off = app.events.on(UserCreated, () => void count++);
    await app.events.emit(UserCreated, { id: 'u1' });
    off();
    await app.events.emit(UserCreated, { id: 'u2' });
    expect(count).toBe(1);
  });

  it('gives each handler a container that resolves app bindings', async () => {
    const app = createApp({ providers: [], config: {}, logger: silent });
    const NAME = token<string>('name');
    app.instance(NAME, 'lw');
    let got: string | undefined;
    app.events.on(UserCreated, (_p, c) => {
      got = c.get(NAME);
    });
    await app.events.emit(UserCreated, { id: 'u1' });
    expect(got).toBe('lw');
  });

  it('runs every handler and then throws a LaunchwrightError with the failure as cause', async () => {
    const app = createApp({ providers: [], config: {}, logger: silent });
    let second = false;
    app.events.on(UserCreated, () => {
      throw new Error('boom');
    });
    app.events.on(UserCreated, () => {
      second = true;
    });
    const err = await app.events.emit(UserCreated, { id: 'u1' }).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(second).toBe(true);
    expect(err).toBeInstanceOf(LaunchwrightError);
    expect((err as LaunchwrightError).code).toBe('kernel.event.handler');
  });

  it('forwards each event to the transport', async () => {
    const app = createApp({ providers: [], config: {}, logger: silent });
    const sent: Array<[string, unknown]> = [];
    app.events.setTransport(async (name, payload) => void sent.push([name, payload]));
    await app.events.emit(UserCreated, { id: 'u1' });
    expect(sent).toEqual([['user.created', { id: 'u1' }]]);
  });
});
