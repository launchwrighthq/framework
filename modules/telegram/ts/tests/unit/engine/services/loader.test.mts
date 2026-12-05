// The loader: a working message that settles to the result, backs off to
// a retry_after, and dedupes an in-flight loader by key. It runs through a feature command, so it
// gets a real context; a fake clock drives the animation cadence.
import { fakeClock } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import type { TgContext } from '../../../../src/engine/services/context.mts';
import { defineFeature } from '../../../../src/engine/services/feature.mts';
import { loader, type LoaderOptions, nextCadence } from '../../../../src/engine/services/loader.mts';
import { makeUpdate } from '../../../../src/testing/index.mts';
import { BOT_A, harness } from '../../../support/harness.mts';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function working(h: ReturnType<typeof harness>): Array<Record<string, unknown>> {
  return h.api.callsOf('sendMessage').filter((c) => String(c.text).startsWith('Working'));
}

function edits(h: ReturnType<typeof harness>): number {
  return h.api.callsOf('editMessageText').length;
}

/** Boots a bot whose `/go` command starts a loader and returns the loader promise. */
async function start(opts: LoaderOptions<string>) {
  const started: Promise<string>[] = [];
  const feat = defineFeature({
    name: 'busy',
    commands: {
      go: (ctx: TgContext) => {
        started.push(loader(ctx, opts));
      },
    },
  });
  const h = harness({ features: [feat] });
  const bot = (await h.registry.get(BOT_A.id))!;
  await h.runtime.process(bot, makeUpdate.command('go'));
  return { h, bot, started };
}

describe('loader (through a feature command)', () => {
  it('shows a working message and settles to the result', async () => {
    const { h, started } = await start({ work: async () => 'ready', clock: fakeClock() });
    await Promise.all(started);
    expect(working(h).length).toBe(1);
    expect(h.api.callsOf('editMessageText').at(-1)).toMatchObject({ text: 'ready' });
  });

  it('edits the message again on the cadence', async () => {
    const clock = fakeClock();
    const work = deferred<string>();
    const { h, started } = await start({ work: () => work.promise, clock, cadenceMs: 1000, frames: ['A', 'B', 'C'] });
    await clock.runDue();
    const before = edits(h);
    await clock.advance(1000);
    expect(edits(h)).toBe(before + 1);
    expect(h.api.callsOf('editMessageText').at(-1)).toMatchObject({ text: 'B' });
    work.resolve('final');
    await Promise.all(started);
    expect(h.api.callsOf('editMessageText').at(-1)).toMatchObject({ text: 'final' });
  });

  it('waits the retry_after before the next frame', async () => {
    const clock = fakeClock();
    const work = deferred<string>();
    const { h, started } = await start({ work: () => work.promise, clock, cadenceMs: 1000, frames: ['A', 'B', 'C'] });
    h.api.fail('editMessageText', { error_code: 429, parameters: { retry_after: 3 } }, { times: 1 });
    await clock.runDue();
    await clock.advance(1000);
    const afterFirst = edits(h);
    await clock.advance(1000);
    expect(edits(h)).toBe(afterFirst);
    await clock.advance(2000);
    expect(edits(h)).toBe(afterFirst + 1);
    work.resolve('final');
    await Promise.all(started);
    expect(h.api.callsOf('editMessageText').at(-1)).toMatchObject({ text: 'final' });
  });

  it('starts no second loader for the same key', async () => {
    const clock = fakeClock();
    const work = deferred<string>();
    const started: Promise<string>[] = [];
    const feat = defineFeature({
      name: 'busy',
      commands: {
        go: (ctx: TgContext) => {
          started.push(loader(ctx, { work: () => work.promise, key: 'dedupe', clock }));
        },
      },
    });
    const h = harness({ features: [feat] });
    const bot = (await h.registry.get(BOT_A.id))!;
    await h.runtime.process(bot, makeUpdate.command('go'));
    await h.runtime.process(bot, makeUpdate.command('go'));
    work.resolve('done');
    await Promise.all(started);
    expect(working(h).length).toBe(1);
    expect(h.api.callsOf('editMessageText').at(-1)).toMatchObject({ text: 'done' });
  });
});

describe('nextCadence', () => {
  it('keeps the base cadence without a retry_after', () => {
    expect(nextCadence(1000, undefined, 60_000)).toBe(1000);
  });

  it('widens the cadence to the retry_after wait', () => {
    expect(nextCadence(1000, 3000, 60_000)).toBe(3000);
  });

  it('caps the widened cadence at the flood cap', () => {
    expect(nextCadence(1000, 120_000, 60_000)).toBe(60_000);
  });

  it('keeps the base cadence for a smaller retry_after', () => {
    expect(nextCadence(2000, 500, 60_000)).toBe(2000);
  });
});
