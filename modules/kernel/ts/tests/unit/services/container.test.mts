import { describe, expect, it } from 'vitest';
import { createApp, createContainer, LaunchwrightError, provider, token } from '../../../src/index.mts';

class Counter {
  static next = 0;
  readonly id = ++Counter.next;
}

const COUNTER = token<Counter>('counter');

describe('container', () => {
  it('returns the same instance for a singleton', () => {
    const c = createContainer();
    c.singleton(COUNTER, () => new Counter());
    expect(c.get(COUNTER)).toBe(c.get(COUNTER));
    expect(c.createScope().get(COUNTER)).toBe(c.get(COUNTER));
  });

  it('returns one scoped instance per scope', () => {
    const c = createContainer();
    c.scoped(COUNTER, () => new Counter());
    const a = c.createScope();
    const b = c.createScope();
    expect(a.get(COUNTER)).toBe(a.get(COUNTER));
    expect(a.get(COUNTER)).not.toBe(b.get(COUNTER));
  });

  it('returns a new instance for a transient', () => {
    const c = createContainer();
    c.transient(COUNTER, () => new Counter());
    expect(c.get(COUNTER)).not.toBe(c.get(COUNTER));
  });

  it('returns the bound value for an instance', () => {
    const c = createContainer();
    const value = new Counter();
    c.instance(COUNTER, value);
    expect(c.get(COUNTER)).toBe(value);
    expect(c.has(COUNTER)).toBe(true);
  });

  it('throws kernel.unbound for an unbound token', () => {
    const c = createContainer();
    expect(c.has(COUNTER)).toBe(false);
    let err: unknown;
    try {
      c.get(COUNTER);
    } catch (thrown) {
      err = thrown;
    }
    expect(err).toBeInstanceOf(LaunchwrightError);
    expect((err as LaunchwrightError).code).toBe('kernel.unbound');
    expect((err as LaunchwrightError).message).toContain('counter');
  });

  it('throws kernel.cycle for a circular dependency', () => {
    const A = token<unknown>('a');
    const B = token<unknown>('b');
    const c = createContainer();
    c.singleton(A, (x) => x.get(B));
    c.singleton(B, (x) => x.get(A));
    expect(() => c.get(A)).toThrowError(expect.objectContaining({ code: 'kernel.cycle' }));
  });

  it('lets a scope bind its own values without changing the parent', () => {
    const REQUEST = token<string>('request');
    const c = createContainer();
    const scope = c.createScope();
    scope.instance(REQUEST, 'r1');
    expect(scope.get(REQUEST)).toBe('r1');
    expect(c.has(REQUEST)).toBe(false);
  });

  it('lets the later binding win and names the provider in bindings()', async () => {
    const MAIL = token<string>('mail');
    const app = createApp({
      config: {},
      providers: [
        provider({ name: 'mail', register: (a) => a.singleton(MAIL, () => 'framework') }),
        provider({ name: 'app', requires: ['mail'], register: (a) => a.singleton(MAIL, () => 'project') }),
      ],
    });
    await app.boot();
    expect(app.get(MAIL)).toBe('project');
    const row = app.bindings().find((b) => b.token === 'mail');
    expect(row).toEqual({ token: 'mail', lifetime: 'singleton', boundBy: 'app' });
  });

  it('disposes singletons in reverse creation order', async () => {
    const order: string[] = [];
    const disposable = (name: string) => ({ dispose: async () => void order.push(name) });
    const FIRST = token<{ dispose(): Promise<void> }>('first');
    const SECOND = token<{ dispose(): Promise<void> }>('second');
    const PLAIN = token<object>('plain');
    const c = createContainer();
    c.singleton(FIRST, () => disposable('first'));
    c.singleton(SECOND, (x) => {
      x.get(FIRST);
      return disposable('second');
    });
    c.singleton(PLAIN, () => ({}));
    c.get(SECOND);
    c.get(PLAIN);
    await c.dispose();
    expect(order).toEqual(['second', 'first']);
  });

  it('disposes scoped instances when the scope is disposed', async () => {
    const order: string[] = [];
    const SCOPED = token<{ dispose(): void }>('scoped');
    const c = createContainer();
    c.scoped(SCOPED, () => ({ dispose: () => void order.push('scoped') }));
    const scope = c.createScope();
    scope.get(SCOPED);
    await scope.dispose();
    expect(order).toEqual(['scoped']);
  });
});

describe('Container.getOr', () => {
  it('returns the bound value when the token has a binding', () => {
    const c = createContainer();
    const counter = new Counter();
    c.instance(COUNTER, counter);
    expect(c.getOr(COUNTER, undefined)).toBe(counter);
  });

  it('returns the fallback when the token has no binding', () => {
    expect(createContainer().getOr(COUNTER, 'none')).toBe('none');
  });

  it('finds a binding of the parent from a scope', () => {
    const c = createContainer();
    c.singleton(COUNTER, () => new Counter());
    expect(c.createScope().getOr(COUNTER, undefined)).toBe(c.get(COUNTER));
  });
});

describe('Container.decorate', () => {
  interface Greeter {
    greet(name: string): string;
  }
  const GREETER = token<Greeter>('greeter');

  it('wraps the instance of the earlier binding', () => {
    const c = createContainer();
    c.singleton(GREETER, () => ({ greet: (name) => `hi ${name}` }));
    c.decorate(GREETER, (inner) => ({ greet: (name) => inner.greet(name).toUpperCase() }));
    expect(c.get(GREETER).greet('ann')).toBe('HI ANN');
  });

  it('applies several decorators in the order of the calls', () => {
    const c = createContainer();
    c.instance(GREETER, { greet: (name: string) => name });
    c.decorate(GREETER, (inner) => ({ greet: (name) => `${inner.greet(name)}1` }));
    c.decorate(GREETER, (inner) => ({ greet: (name) => `${inner.greet(name)}2` }));
    expect(c.get(GREETER).greet('x')).toBe('x12');
  });

  it('keeps the lifetime of the decorated binding', () => {
    const c = createContainer();
    c.scoped(COUNTER, () => new Counter());
    c.decorate(COUNTER, (inner) => inner);
    const a = c.createScope();
    expect(a.get(COUNTER)).toBe(a.get(COUNTER));
    expect(a.get(COUNTER)).not.toBe(c.createScope().get(COUNTER));
  });

  it('builds the inner instance of a transient for each call', () => {
    const c = createContainer();
    c.transient(COUNTER, () => new Counter());
    c.decorate(COUNTER, (inner) => inner);
    expect(c.get(COUNTER)).not.toBe(c.get(COUNTER));
  });

  it('lists each decorator with its binder in bindings()', async () => {
    const app = createApp({
      config: {},
      providers: [
        provider({ name: 'mail', register: (a) => a.singleton(GREETER, () => ({ greet: (n) => n })) }),
        provider({ name: 'app', requires: ['mail'], register: (a) => a.decorate(GREETER, (inner) => inner) }),
      ],
    });
    await app.boot();
    expect(app.bindings().find((b) => b.token === 'greeter')).toEqual({ token: 'greeter', lifetime: 'singleton', boundBy: 'mail', decoratedBy: ['app'] });
    await app.shutdown();
  });

  it('throws kernel.unbound for a token with no binding', () => {
    expect(() => createContainer().decorate(GREETER, (inner) => inner)).toThrowError(expect.objectContaining({ code: 'kernel.unbound' }));
  });

  it('disposes the wrapper once when it forwards dispose to the inner instance', async () => {
    const disposed: string[] = [];
    const DISPOSABLE = token<{ dispose(): void }>('disposable');
    const c = createContainer();
    c.singleton(DISPOSABLE, () => ({ dispose: () => void disposed.push('inner') }));
    c.decorate(DISPOSABLE, (inner) => new Proxy(inner, {}));
    c.get(DISPOSABLE);
    await c.dispose();
    expect(disposed).toEqual(['inner']);
  });

  it('disposes the inner instance when the wrapper has no dispose', async () => {
    const disposed: string[] = [];
    const DISPOSABLE = token<object>('disposable');
    const c = createContainer();
    c.singleton(DISPOSABLE, () => ({ dispose: () => void disposed.push('inner') }));
    c.decorate(DISPOSABLE, () => ({}));
    c.get(DISPOSABLE);
    await c.dispose();
    expect(disposed).toEqual(['inner']);
  });
});
