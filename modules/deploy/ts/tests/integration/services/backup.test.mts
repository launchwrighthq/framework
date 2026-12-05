// The backup script in bash, with stub docker, gpg and hostname binaries in a temp folder.
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { backupPaths, backupSettings, renderBackupScript, renderBackupTimer } from '../../../src/index.mts';

const KEY = 'k'.repeat(40);
const DB_PASSWORD = 'db-sekret';

const STUBS: Record<string, string> = {
  // `docker run`: pg_dump and tar print a plain stream; rclone rcat stores its stdin under the upload folder.
  docker: [
    '#!/usr/bin/env bash',
    'printf "%s\\n" "$*" >> "$STUB_DIR/docker.log"',
    'case "$*" in',
    '  *pg_dump*) echo "PLAIN-DUMP" ;;',
    '  *" tar -czf "*) echo "PLAIN-TAR" ;;',
    '  *" rcat "*) dest="${@: -1}"; mkdir -p "$STUB_DIR/upload"; cat > "$STUB_DIR/upload/$(basename "$dest")"; printf "%s\\n" "$dest" >> "$STUB_DIR/uploads.log"',
    '    printf "%s %s\\n" "${RCLONE_CONFIG_OFFSITE_ACCESS_KEY_ID:+id}" "${RCLONE_CONFIG_OFFSITE_SECRET_ACCESS_KEY:+secret}" >> "$STUB_DIR/credentials.log" ;;',
    '  *) echo "docker stub: $*" >&2; exit 127 ;;',
    'esac',
  ].join('\n'),
  // gpg: the passphrase arrives on fd 3; the output wraps stdin so a test sees it went through.
  gpg: ['#!/usr/bin/env bash', 'printf "%s\\n" "$*" >> "$STUB_DIR/gpg.log"', 'read -r pass <&3', 'printf "%s" "$pass" > "$STUB_DIR/gpg.pass"', 'printf "ENC["; cat; printf "]"'].join('\n'),
  gpgconf: '#!/usr/bin/env bash\nexit 0',
  hostname: '#!/usr/bin/env bash\necho node-1',
};

const DEFAULT_SETTINGS = { keep: 2, database: {}, volumes: ['uploads'] };

function world(env: string, opts: { project?: string; settings?: Record<string, unknown> } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'lw-backup-'));
  const stubs = join(root, 'bin');
  mkdirSync(stubs);
  for (const [name, text] of Object.entries(STUBS)) {
    writeFileSync(join(stubs, name), `${text}\n`);
    chmodSync(join(stubs, name), 0o755);
  }
  const app = join(root, 'srv');
  mkdirSync(join(app, 'releases', 'r1'), { recursive: true });
  writeFileSync(join(app, 'current'), 'r1');
  writeFileSync(join(app, 'releases', 'r1', '.env'), env);
  const copies = join(root, 'copies');
  const script = join(root, 'backup.sh');
  writeFileSync(script, renderBackupScript(opts.project ?? 'app', app, backupSettings.parse({ ...(opts.settings ?? DEFAULT_SETTINGS), dir: copies })));
  const run = () => spawnSync('bash', [script], { encoding: 'utf8', env: { ...process.env, PATH: `${stubs}:${process.env.PATH ?? ''}`, STUB_DIR: root } });
  return { root, copies, run };
}

const ENV = [`BACKUP_ENCRYPTION_KEY=${KEY}`, `DATABASE_URL=postgres://app:${DB_PASSWORD}@db:5432/app`].join('\n');
const OFFSITE = ['BACKUP_S3_ENDPOINT=https://s3.example.com', 'BACKUP_S3_BUCKET=backups', 'BACKUP_S3_ACCESS_KEY_ID=AKIA1', 'BACKUP_S3_SECRET_ACCESS_KEY=s3-sekret'].join('\n');

describe('renderBackupScript', () => {
  it('writes only encrypted copies at mode 0600, and the key reaches gpg on fd 3 only', () => {
    const w = world(`${ENV}\n`);
    const r = w.run();
    expect(r.status).toBe(0);
    const files = readdirSync(w.copies).sort();
    expect(files).toHaveLength(2);
    expect(files[0]).toMatch(/^app-db-\d{8}T\d{6}Z\.dump\.gpg$/);
    expect(files[1]).toMatch(/^app-uploads-\d{8}T\d{6}Z\.tar\.gz\.gpg$/);
    expect(readFileSync(join(w.copies, files[0] as string), 'utf8')).toBe('ENC[PLAIN-DUMP\n]');
    for (const f of files) expect(statSync(join(w.copies, f)).mode & 0o077).toBe(0);
    expect(readFileSync(join(w.root, 'gpg.pass'), 'utf8')).toBe(KEY);
    const argv = readFileSync(join(w.root, 'docker.log'), 'utf8') + readFileSync(join(w.root, 'gpg.log'), 'utf8');
    expect(argv).not.toContain(KEY);
    expect(argv).not.toContain(DB_PASSWORD);
    expect(r.stderr).toContain('no BACKUP_S3_ENDPOINT in the release env: the copies stay on this host');
  });

  it('uploads each new copy to the bucket under the host name, with the credentials as env', () => {
    const w = world(`${ENV}\n${OFFSITE}\n`);
    expect(w.run().status).toBe(0);
    const uploads = readFileSync(join(w.root, 'uploads.log'), 'utf8').trim().split('\n');
    expect(uploads).toHaveLength(2);
    expect(uploads.every((u) => u.startsWith('offsite:backups/node-1/app-'))).toBe(true);
    expect(readFileSync(join(w.root, 'docker.log'), 'utf8')).not.toContain('s3-sekret');
  });

  it('refuses a short encryption key and writes no copy', () => {
    const w = world(`BACKUP_ENCRYPTION_KEY=short\nDATABASE_URL=postgres://x\n`);
    const r = w.run();
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('BACKUP_ENCRYPTION_KEY in the release env must be 32 characters or more');
    expect(statSync(w.copies, { throwIfNoEntry: false })).toBeUndefined();
  });
});

interface SampleBackup {
  project: string;
  settings: Record<string, unknown>;
  env: Record<string, string>;
  keyRenames: Record<string, string>;
  expected: { gpgArgs: string; unit: string; onCalendar: string; persistent: string; volumeMounts: string[]; neverInArgv: string[] };
}

const sampleApp = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', '..', 'fixtures', 'sample-app', 'backup.json'), 'utf8')) as SampleBackup;

/** The app env as a release env: the renamed keys, one line each. */
function sampleAppEnv(): string {
  return Object.entries(sampleApp.env)
    .map(([name, value]) => `${sampleApp.keyRenames[name] ?? name}=${value}\n`)
    .join('');
}

describe('renderBackupScript on the sample app backup', () => {
  const run = () => {
    const w = world(sampleAppEnv(), { project: sampleApp.project, settings: sampleApp.settings });
    return { w, r: w.run() };
  };

  it('encrypts each copy with the expected gpg arguments', () => {
    const { w, r } = run();
    expect(r.status).toBe(0);
    const calls = readFileSync(join(w.root, 'gpg.log'), 'utf8').trim().split('\n');
    expect(calls).toHaveLength(1 + sampleApp.expected.volumeMounts.length);
    for (const call of calls) expect(call.replace(/^--homedir \S+ /, '')).toBe(sampleApp.expected.gpgArgs);
    expect(readFileSync(join(w.root, 'gpg.pass'), 'utf8')).toBe(sampleApp.env.BACKUP_ENCRYPTION_KEY);
  });

  it('archives the volumes of the compose project and dumps with the database image', () => {
    const { w } = run();
    const docker = readFileSync(join(w.root, 'docker.log'), 'utf8');
    for (const volume of sampleApp.expected.volumeMounts) expect(docker).toContain(`${volume}:/v:ro`);
    expect(docker).toContain((sampleApp.settings.database as { image: string }).image);
  });

  it('uploads with the renamed bucket key pair and keeps every secret out of argv', () => {
    const { w } = run();
    const uploads = readFileSync(join(w.root, 'uploads.log'), 'utf8').trim().split('\n');
    expect(uploads).toHaveLength(1 + sampleApp.expected.volumeMounts.length);
    expect(uploads.every((u) => u.startsWith(`offsite:${sampleApp.env.BACKUP_S3_BUCKET}/node-1/${sampleApp.project}-`))).toBe(true);
    expect(readFileSync(join(w.root, 'credentials.log'), 'utf8').trim().split('\n')).toEqual(uploads.map(() => 'id secret'));
    const argv = readFileSync(join(w.root, 'docker.log'), 'utf8') + readFileSync(join(w.root, 'gpg.log'), 'utf8');
    for (const name of sampleApp.expected.neverInArgv) expect(argv).not.toContain(sampleApp.env[name]);
  });

  it('names the unit after the project and runs the timer on the schedule', () => {
    const s = backupSettings.parse(sampleApp.settings);
    expect(backupPaths(sampleApp.project, '/srv/app', s).unit).toBe(sampleApp.expected.unit);
    const timer = renderBackupTimer(sampleApp.project, '/srv/app', s).split('\n');
    expect(timer).toContain(`OnCalendar=${sampleApp.expected.onCalendar}`);
    expect(timer).toContain(`Persistent=${sampleApp.expected.persistent}`);
  });
});
