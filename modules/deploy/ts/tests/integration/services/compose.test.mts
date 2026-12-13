// The Caddy reload line of a switch in bash, with stub docker and sleep binaries in a temp folder.
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { CADDY_RELOAD_ATTEMPTS, caddyReloadCommand } from '../../../src/index.mts';

const REFUSED = 'Error: sending configuration to instance: performing request: Post "http://localhost:2019/load": dial tcp [::1]:2019: connect: connection refused';
const BAD_CONFIG = 'Error: adapting config using caddyfile: unrecognized directive: reverse_proxi';

/** A host whose `docker` answers each call with the next line of `answers` (`ok` exits 0), and repeats the last one. */
async function host(answers: string[]) {
  const root = await tmpDir();
  const bin = join(root, 'bin');
  mkdirSync(bin);
  writeFileSync(join(root, 'answers'), `${answers.join('\n')}\n`);
  const docker = [
    '#!/bin/sh',
    'printf "%s\\n" "$*" >> "$STUB_DIR/docker.log"',
    'n=$(wc -l < "$STUB_DIR/docker.log")',
    'line=$(sed -n "${n}p" "$STUB_DIR/answers")',
    '[ -n "$line" ] || line=$(tail -n 1 "$STUB_DIR/answers")',
    '[ "$line" = ok ] && exit 0',
    'printf "%s\\n" "$line" >&2',
    'exit 1',
  ];
  writeFileSync(join(bin, 'docker'), `${docker.join('\n')}\n`);
  writeFileSync(join(bin, 'sleep'), '#!/bin/sh\nprintf "%s\\n" "$1" >> "$STUB_DIR/sleep.log"\n');
  chmodSync(join(bin, 'docker'), 0o755);
  chmodSync(join(bin, 'sleep'), 0o755);
  const run = () => spawnSync('bash', ['-c',caddyReloadCommand("docker compose -p 'app' -f '/srv/app/releases/r1/compose.yaml'")], { encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}`, STUB_DIR: root } });
  const lines = (name: string): string[] => {
    try {
      return readFileSync(join(root, name), 'utf8').trim().split('\n').filter(Boolean);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw err;
    }
  };
  return { run, lines };
}

describe('caddyReloadCommand', () => {
  it('retries the reload while the Caddy admin API refuses the connection', async () => {
    const h = await host([REFUSED, 'Error response from daemon: Container 4f1c is restarting, wait until the container is running', 'ok']);
    const r = h.run();
    expect(r.status).toBe(0);
    expect(h.lines('docker.log')).toEqual(Array(3).fill("compose -p app -f /srv/app/releases/r1/compose.yaml exec -T caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile"));
    expect(h.lines('sleep.log')).toEqual(['1', '1']);
  });

  it('fails at once on a config error and prints it', async () => {
    const h = await host([BAD_CONFIG]);
    const r = h.run();
    expect(r.status).toBe(1);
    expect(r.stderr).toContain(BAD_CONFIG);
    expect(h.lines('docker.log')).toHaveLength(1);
    expect(h.lines('sleep.log')).toEqual([]);
  });

  it('gives up when the admin API never answers, and names the wait', async () => {
    const h = await host([REFUSED]);
    const r = h.run();
    expect(r.status).toBe(1);
    expect(h.lines('docker.log')).toHaveLength(CADDY_RELOAD_ATTEMPTS);
    expect(r.stderr).toContain(REFUSED);
    expect(r.stderr).toContain(`caddy did not accept the reload within ${CADDY_RELOAD_ATTEMPTS} s`);
  });
});
