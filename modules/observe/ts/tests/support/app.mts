import { type App, CLOCK, createApp } from '@launchwrighthq/kernel';
import { type FakeClock, fakeClock } from '@launchwrighthq/testing';
import { observeProvider } from '../../src/index.mts';

/** A booted app with the fake log driver and the fake error tracker, on a fake clock. */
export async function observeApp(start = '2027-01-15T08:00:00Z'): Promise<{ app: App; clock: FakeClock }> {
  const clock = fakeClock(start);
  const app = createApp({ providers: [observeProvider], config: { observe: { logs: { default: 'fake' }, errors: { default: 'fake' } } } });
  app.instance(CLOCK, clock);
  await app.boot();
  return { app, clock };
}

/** Runs a command spec and keeps its output lines. */
export async function runCliCommand(
  command: { run(args: string[], opts: never): Promise<number> },
  args: string[],
  app: App,
): Promise<{ code: number; out: string[]; err: string[] }> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await command.run(args, { out: (l: string) => out.push(l), err: (l: string) => err.push(l), app } as never);
  return { code, out, err };
}
