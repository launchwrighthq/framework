import type { App } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { ERRORS, errorsCommand, type FakeErrorTracker } from '../../../src/index.mts';
import { observeApp, runCliCommand } from '../../support/app.mts';

let app: App | undefined;
afterEach(async () => {
  await app?.shutdown();
  app = undefined;
});

async function booted(): Promise<{ app: App; tracker: FakeErrorTracker }> {
  const b = await observeApp();
  app = b.app;
  return { app: b.app, tracker: b.app.get(ERRORS).driver() as FakeErrorTracker };
}

describe('lw errors', () => {
  it('lists one issue per error group with its count', async () => {
    const { app, tracker } = await booted();
    await tracker.capture(new Error('save failed'));
    await tracker.capture(new Error('save failed'));
    const r = await runCliCommand(errorsCommand, ['list'], app);
    expect(r.code).toBe(0);
    expect(r.out).toHaveLength(1);
    expect(r.out[0]).toMatch(/^fake-1 +2 \S+ error +Error: save failed$/);
  });

  it('shows the newest event of an issue and exits 1 for a missing issue', async () => {
    const { app, tracker } = await booted();
    const id = await tracker.capture(new Error('save failed'), { tags: { area: 'billing' } });
    const r = await runCliCommand(errorsCommand, ['show', 'fake-1'], app);
    expect(r.out).toContain(`latest event ${id}`);
    expect(r.out).toContain('  Error: save failed');
    expect(r.out).toContain('  tag area=billing');
    expect((await runCliCommand(errorsCommand, ['show', 'fake-9'], app)).code).toBe(1);
  });

  it('sends a smoke event and finds it stored', async () => {
    const { app, tracker } = await booted();
    const r = await runCliCommand(errorsCommand, ['smoke'], app);
    const id = tracker.events[0]!.event_id;
    expect(r).toEqual({ code: 0, out: [`sent event ${id}`, `the tracker stored event ${id} (attempt 1)`], err: [] });
    expect(tracker.events[0]!.exception.values[0]!.value).toBe('lw errors smoke 2027-01-15T08:00:00.000Z');
  });

  it('prints a fingerprint of each DSN and the DSN only with reveal', async () => {
    const { app } = await booted();
    const hidden = await runCliCommand(errorsCommand, ['dsn'], app);
    expect(hidden.out[0]).toMatch(/^fake active Default: errors\.invalid\/1 sha256 [0-9a-f]{8}$/);
    expect((await runCliCommand(errorsCommand, ['dsn', '--reveal'], app)).out).toEqual(['fake active Default: https://fakekey@errors.invalid/1']);
  });

  it('prints the usage for an unknown subcommand', async () => {
    const { app } = await booted();
    const r = await runCliCommand(errorsCommand, ['purge'], app);
    expect(r.code).toBe(2);
    expect(r.err[0]).toBe('unknown subcommand purge');
  });
});
