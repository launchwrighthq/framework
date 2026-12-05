import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { reloadRun, Supervisor } from '../../../src/index.mts';

/** A reload of a run with no surface, whose migration step does `migrate`. */
async function reload(migrate: () => Promise<void>): Promise<{ ok: boolean; lines: string[] }> {
  const lines: string[] = [];
  const ok = await reloadRun({ supervisor: new Supervisor({ log: () => undefined }), workers: [], others: [], migrate, timeoutMs: 5000, log: (l) => lines.push(l) });
  return { ok, lines };
}

describe('reloadRun', () => {
  it('logs each step and gives true when every step passes', async () => {
    expect(await reload(async () => undefined)).toEqual({
      ok: true,
      lines: ['reload: no worker to drain', 'reload: applying migrations', 'reload: restarting no surface', 'reload: the run serves again'],
    });
  });

  it('stops after a failed migration and names its error', async () => {
    const failed = await reload(async () => {
      throw new LaunchwrightError('dev.db.pending', '1 migration(s) pending: 0002_users.');
    });
    expect(failed).toEqual({
      ok: false,
      lines: ['reload: no worker to drain', 'reload: applying migrations', 'reload: migration failed: dev.db.pending: 1 migration(s) pending: 0002_users.; the drained workers start again'],
    });
  });
});
