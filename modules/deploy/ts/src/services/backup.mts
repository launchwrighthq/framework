// The encrypted backup unit of a compose node: a script, a systemd service and a timer. The
// script dumps the database and archives named volumes, encrypts each file with the host's gpg
// before it touches the disk, keeps the newest copies, and uploads them to an S3 bucket when the
// release env names one.
import { z } from '@launchwrighthq/kernel';
import { shq } from '@launchwrighthq/kernel/text';

const NAME = /^[a-z0-9][a-z0-9_-]*$/;
const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** `[targets.<name>.backup]` of a compose target. */
export const backupSettings = z.object({
  /** The systemd `OnCalendar` of the timer. Default: each day at 03:30 host time. */
  schedule: z.string().regex(/^[A-Za-z0-9*:,./ -]+$/, 'an OnCalendar value').default('*-*-* 03:30:00'),
  /** The encrypted copies of each kind that stay on the host. */
  keep: z.number().int().min(1).max(365).default(7),
  /** The folder of the copies on the host. Default `/var/backups/<project>`. */
  dir: z.string().startsWith('/').optional(),
  /** A `pg_dump -Fc` of the URL in this release env key. Omit it for no database dump. */
  database: z
    .object({
      urlKey: z.string().regex(ENV_KEY).default('DATABASE_URL'),
      /** The image whose `pg_dump` runs. Its major version must be at least the server's. */
      image: z.string().min(1).default('postgres:17-alpine'),
    })
    .optional(),
  /** Named volumes of the compose project, each archived as a tar.gz. */
  volumes: z.array(z.string().regex(NAME)).default([]),
  /** The release env key that holds the encryption passphrase: 32 characters or more. */
  keyName: z.string().regex(ENV_KEY).default('BACKUP_ENCRYPTION_KEY'),
  /** The image of the upload. */
  rcloneImage: z.string().min(1).default('rclone/rclone:1.68.2'),
});
export type BackupSettings = z.infer<typeof backupSettings>;

/** The release env keys of an upload. Without `BACKUP_S3_ENDPOINT`, the copies stay on the host. */
export const OFFSITE_KEYS = ['BACKUP_S3_ENDPOINT', 'BACKUP_S3_BUCKET', 'BACKUP_S3_ACCESS_KEY_ID', 'BACKUP_S3_SECRET_ACCESS_KEY'] as const;

/** The paths of the unit on a node. */
export function backupPaths(project: string, dir: string, s: BackupSettings) {
  const unit = `${project}-backup`;
  return {
    unit,
    script: `${dir}/backup/backup.sh`,
    service: `${dir}/backup/${unit}.service`,
    timer: `${dir}/backup/${unit}.timer`,
    copies: s.dir ?? `/var/backups/${project}`,
  };
}

/**
 * The backup script. It reads the release env of `<dir>/current` with a parser that runs nothing,
 * gives the passphrase to gpg on fd 3 and the bucket credentials to rclone as env, so no value
 * reaches argv or a log line. A pipe failure fails the run, and a partial file is removed.
 */
export function renderBackupScript(project: string, dir: string, s: BackupSettings): string {
  const p = backupPaths(project, dir, s);
  const lines = [
    '#!/usr/bin/env bash',
    `# The encrypted backup of ${project}. Written by lw deploy backup; do not edit it here.`,
    '# Decrypt a copy: gpg --batch --pinentry-mode loopback --passphrase-fd 3 -d FILE.gpg 3< <(printf %s "$KEY")',
    'set -euo pipefail',
    '# The last part of a pipe runs in this shell, so store() keeps its list of new copies.',
    'shopt -s lastpipe',
    `PROJECT=${shq(project)}`,
    `APP_DIR=${shq(dir)}`,
    `BACKUP_DIR=${shq(p.copies)}`,
    `KEEP=${s.keep}`,
    `RCLONE_IMAGE=${shq(s.rcloneImage)}`,
    'log() { echo "backup: $*" >&2; }',
    'die() { log "error: $*"; exit 1; }',
    '',
    'release=$(cat "$APP_DIR/current" 2>/dev/null) || die "no current release in $APP_DIR"',
    'ENV_FILE="$APP_DIR/releases/$release/.env"',
    '[ -f "$ENV_FILE" ] || die "$ENV_FILE is missing"',
    '# The last value of a key in the env file. The file is parsed, never sourced.',
    'env_get() { sed -n "s/^$1=//p" "$ENV_FILE" | tail -n 1; }',
    '',
    `backup_key=$(env_get ${s.keyName})`,
    `[ \${#backup_key} -ge 32 ] || die "${s.keyName} in the release env must be 32 characters or more"`,
    'gpg_home=$(mktemp -d)',
    'stamp=$(date -u +%Y%m%dT%H%M%SZ)',
    'partial=""',
    'cleanup() { [ -z "$partial" ] || rm -f -- "$partial"; gpgconf --homedir "$gpg_home" --kill all 2>/dev/null || true; rm -rf -- "$gpg_home"; }',
    'trap cleanup EXIT',
    'install -d -m 0700 "$BACKUP_DIR"',
    '# AES-256 with an integrity check: gpg refuses a changed file. The passphrase goes in on fd 3.',
    'encrypt() { gpg --homedir "$gpg_home" --batch --quiet --no-symkey-cache --pinentry-mode loopback --passphrase-fd 3 --symmetric --cipher-algo AES256 --compress-algo none 3< <(printf \'%s\\n\' "$backup_key"); }',
    '# Reads the plain stream on stdin and writes only its encrypted form, at mode 0600.',
    'store() {',
    '  local final="$BACKUP_DIR/$1"',
    '  partial="$final.partial"',
    '  (umask 077 && encrypt > "$partial")',
    '  [ -s "$partial" ] || die "$1 is empty"',
    '  mv -f -- "$partial" "$final"',
    '  partial=""',
    '  NEW+=("$final")',
    '  log "wrote $final"',
    '}',
    'NEW=()',
  ];
  if (s.database) {
    lines.push(
      '',
      `db_url=$(env_get ${s.database.urlKey})`,
      `[ -n "$db_url" ] || die "${s.database.urlKey} is empty in the release env"`,
      `PGDUMP_URL="$db_url" docker run --rm -i --network host -e PGDUMP_URL ${shq(s.database.image)} sh -c 'exec pg_dump -Fc --no-owner "$PGDUMP_URL"' | store "$PROJECT-db-$stamp.dump.gpg"`,
    );
  }
  for (const volume of s.volumes) {
    lines.push(`docker run --rm -v ${shq(`${project}_${volume}`)}:/v:ro alpine:3.22 tar -czf - -C /v . | store "$PROJECT-${volume}-$stamp.tar.gz.gpg"`);
  }
  lines.push(
    '',
    '# Keep the newest $KEEP copies of each kind.',
    'prune() {',
    '  local f',
    '  find "$BACKUP_DIR" -maxdepth 1 -name "$1" -printf \'%T@ %p\\n\' | sort -rn | tail -n +"$((KEEP + 1))" | cut -d\' \' -f2- | while read -r f; do rm -f -- "$f"; log "removed $f"; done',
    '}',
  );
  if (s.database) lines.push('prune "$PROJECT-db-*.dump.gpg"');
  for (const volume of s.volumes) lines.push(`prune "$PROJECT-${volume}-*.tar.gz.gpg"`);
  lines.push(
    '',
    'endpoint=$(env_get BACKUP_S3_ENDPOINT)',
    'if [ -z "$endpoint" ]; then',
    '  log "no BACKUP_S3_ENDPOINT in the release env: the copies stay on this host"',
    '  exit 0',
    'fi',
    'bucket=$(env_get BACKUP_S3_BUCKET)',
    '[ -n "$bucket" ] || die "BACKUP_S3_ENDPOINT is set, so BACKUP_S3_BUCKET is required"',
    'export RCLONE_CONFIG_OFFSITE_TYPE=s3 RCLONE_CONFIG_OFFSITE_PROVIDER=Other RCLONE_CONFIG_OFFSITE_NO_CHECK_BUCKET=true',
    'export RCLONE_CONFIG_OFFSITE_ENDPOINT="$endpoint"',
    'RCLONE_CONFIG_OFFSITE_ACCESS_KEY_ID=$(env_get BACKUP_S3_ACCESS_KEY_ID)',
    'RCLONE_CONFIG_OFFSITE_SECRET_ACCESS_KEY=$(env_get BACKUP_S3_SECRET_ACCESS_KEY)',
    'export RCLONE_CONFIG_OFFSITE_ACCESS_KEY_ID RCLONE_CONFIG_OFFSITE_SECRET_ACCESS_KEY',
    'host=$(hostname -s)',
    'for f in "${NEW[@]}"; do',
    '  docker run --rm -i -e RCLONE_CONFIG_OFFSITE_TYPE -e RCLONE_CONFIG_OFFSITE_PROVIDER -e RCLONE_CONFIG_OFFSITE_NO_CHECK_BUCKET \\',
    '    -e RCLONE_CONFIG_OFFSITE_ENDPOINT -e RCLONE_CONFIG_OFFSITE_ACCESS_KEY_ID -e RCLONE_CONFIG_OFFSITE_SECRET_ACCESS_KEY \\',
    '    "$RCLONE_IMAGE" rcat "offsite:$bucket/$host/$(basename "$f")" < "$f" || die "the upload of $(basename "$f") failed; the copy on this host stays"',
    '  log "uploaded $host/$(basename "$f")"',
    'done',
    '',
  );
  return lines.join('\n');
}

/** The systemd service: one run of the script as root, so it reads the release env and docker. */
export function renderBackupService(project: string, dir: string, s: BackupSettings): string {
  const p = backupPaths(project, dir, s);
  return [
    '[Unit]',
    `Description=Encrypted backup of ${project}`,
    'Wants=network-online.target',
    'After=network-online.target docker.service',
    '',
    '[Service]',
    'Type=oneshot',
    `ExecStart=/usr/bin/env bash ${p.script}`,
    'Nice=10',
    'IOSchedulingClass=idle',
    '',
  ].join('\n');
}

/** The systemd timer. `Persistent` runs a missed backup after the host was off. */
export function renderBackupTimer(project: string, dir: string, s: BackupSettings): string {
  return ['[Unit]', `Description=Encrypted backup of ${project}, ${s.schedule}`, '', '[Timer]', `OnCalendar=${s.schedule}`, 'Persistent=true', 'RandomizedDelaySec=300', '', '[Install]', 'WantedBy=timers.target', ''].join('\n');
}
