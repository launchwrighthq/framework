import { describe, expect, it } from 'vitest';
import { pgEnv, type ProcessCall, type ProcessResult, restoreBackup } from '../../../src/index.mts';

const KEY = 'k'.repeat(40);
const URL_WITH_SECRET = 'postgres://app:db%20sekret@db.internal:6432/app_copy?sslmode=require';

/** A runner that answers psql with `tables` and records every call. */
function runner(tables: number[], restore: ProcessResult = { code: 0, stdout: '', stderr: '' }) {
  const calls: ProcessCall[] = [];
  const counts = [...tables];
  const run = async (call: ProcessCall): Promise<ProcessResult> => {
    calls.push(call);
    if (call.command === 'bash') return restore;
    return { code: 0, stdout: `${counts.shift() ?? 0}\n`, stderr: '' };
  };
  return { calls, run };
}

const input = (run: ReturnType<typeof runner>['run'], extra: { replace?: boolean; image?: string } = {}) => ({
  file: '/backups/app-db-20260501T033000Z.dump.gpg',
  into: URL_WITH_SECRET,
  passphrase: KEY,
  replace: extra.replace ?? false,
  cwd: '/srv',
  env: { PATH: '/usr/bin' },
  run,
  ...(extra.image ? { image: extra.image } : {}),
});

describe('pgEnv', () => {
  it('splits a URL into the libpq keys with the decoded password', () => {
    expect(pgEnv(URL_WITH_SECRET)).toEqual({ PGHOST: 'db.internal', PGPORT: '6432', PGDATABASE: 'app_copy', PGUSER: 'app', PGPASSWORD: 'db sekret', PGSSLMODE: 'require' });
  });

  it('refuses a URL of another scheme or without a database', () => {
    expect(() => pgEnv('mysql://h/db')).toThrow(expect.objectContaining({ code: 'deploy.restore.url' }));
    expect(() => pgEnv('postgres://h/')).toThrow(expect.objectContaining({ code: 'deploy.restore.url' }));
  });
});

describe('restoreBackup', () => {
  it('keeps the passphrase and the database password out of every argv', async () => {
    const r = runner([0, 4]);
    expect(await restoreBackup(input(r.run))).toEqual({ tablesBefore: 0, tablesAfter: 4 });
    const argv = r.calls.flatMap((c) => [c.command, ...c.args]).join(' ');
    expect(argv).not.toContain(KEY);
    expect(argv).not.toContain('sekret');
    const restore = r.calls.find((c) => c.command === 'bash');
    expect(restore?.env).toMatchObject({ LW_RESTORE_KEY: KEY, PGPASSWORD: 'db sekret', PATH: '/usr/bin' });
    expect(restore?.args.slice(3)).toEqual(['/backups/app-db-20260501T033000Z.dump.gpg', 'pg_restore', '--no-owner', '--no-privileges', '--exit-on-error', '--single-transaction', '--dbname', 'app_copy']);
  });

  it('refuses a target database that holds tables unless replace is set', async () => {
    const r = runner([3]);
    await expect(restoreBackup(input(r.run))).rejects.toMatchObject({ code: 'deploy.restore.not-empty', context: { tables: 3 } });
    expect(r.calls.map((c) => c.command)).toEqual(['psql']);
    const replace = runner([3, 3]);
    await restoreBackup(input(replace.run, { replace: true }));
    expect(replace.calls.find((c) => c.command === 'bash')?.args).toContain('--clean');
  });

  it('runs psql and pg_restore through docker with the keys by name when an image is set', async () => {
    const r = runner([0, 1]);
    await restoreBackup(input(r.run, { image: 'postgres:17-alpine' }));
    expect(r.calls[0]?.command).toBe('docker');
    expect(r.calls[0]?.args.slice(0, 8)).toEqual(['run', '--rm', '-i', '--network', 'host', '-e', 'PGHOST', '-e']);
    expect(r.calls[0]?.args).toContain('postgres:17-alpine');
    expect(r.calls.find((c) => c.command === 'bash')?.args[4]).toBe('docker');
  });

  it('refuses a file that is not a database copy and a short passphrase', async () => {
    const r = runner([0]);
    await expect(restoreBackup({ ...input(r.run), file: '/backups/app-uploads.tar.gz.gpg' })).rejects.toMatchObject({ code: 'deploy.restore.file' });
    await expect(restoreBackup({ ...input(r.run), passphrase: 'short' })).rejects.toMatchObject({ code: 'deploy.restore.key' });
    expect(r.calls).toEqual([]);
  });

  it('names the last error line when the restore fails', async () => {
    const r = runner([0], { code: 1, stdout: '', stderr: 'gpg: decryption failed: Bad session key\n' });
    await expect(restoreBackup(input(r.run))).rejects.toMatchObject({ code: 'deploy.restore.failed', message: expect.stringContaining('Bad session key') });
  });
});
