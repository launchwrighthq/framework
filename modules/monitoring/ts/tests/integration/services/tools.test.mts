// Each tool's own config check, run against the rendered files. promtool and `docker compose
// config` read files only. The image checks (amtool, vmalert -dryRun, victoria-metrics -dryRun on
// the scrape config, victoria-logs with the rendered flags, GlitchTip `manage.py check` with the
// rendered environment, caddy validate) run in containers with no network. Each image check has a
// broken input that the tool refuses. No check talks to a running service. module.toml [testing]
// binaries lists promtool, docker and sleep, so a machine without them fails these tests.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_IMAGES, renderStack, writeTree } from '../../../src/index.mts';
import { fullConfig } from '../../support/full-config.mts';

/** A bcrypt hash of "test". Caddy refuses a basic_auth user without a valid hash. */
const HASH = '$2a$14$Zkx19XLiW6VYouLHR5NmfOFU0z2GTNmpkT/5qqR7hx4IjWJPDhjvG';

let dir = '';
const stack = renderStack(fullConfig());

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'lw-monitoring-tools-'));
  await writeTree(dir, stack.files);
});
afterAll(() => {
  if (dir !== '') rmSync(dir, { recursive: true, force: true });
});

function run(cmd: string, args: string[], env: Record<string, string> = {}): { code: number; out: string; stdout: string } {
  const r = spawnSync(cmd, args, { encoding: 'utf8', env: { ...process.env, ...env } });
  if (r.error) throw r.error;
  return { code: r.status ?? 1, out: `${r.stdout}${r.stderr}`, stdout: r.stdout };
}

const dummyEnv = (): Record<string, string> =>
  Object.fromEntries(stack.secrets.map((b) => [b.env, b.env.endsWith('_HASH') ? HASH : b.env.endsWith('_EMAIL_URL') ? 'smtp://u:p@smtp.example.com:587' : 'x']));

/** One service of compose.yml with every variable filled from `dummyEnv`, as `docker compose config` resolves it. */
function composeService(name: string): { command?: unknown; environment?: unknown } {
  const r = run('docker', ['compose', '-f', join(dir, 'compose.yml'), 'config', '--format', 'json'], dummyEnv());
  expect(r).toMatchObject({ code: 0 });
  const services = (JSON.parse(r.out) as { services: Record<string, { command?: unknown; environment?: unknown }> }).services;
  const service = services[name];
  if (service === undefined) throw new Error(`compose.yml has no service ${name}`);
  return service;
}

/**
 * Runs `image args` in a container with no network until its log shows `ready`, then removes it.
 * `ok` is false when the process exits first (a flag it refuses) or stays silent for 30 s.
 */
function startsAndServes(image: string, args: string[], ready: string): { ok: boolean; out: string } {
  // A first `docker run` of an image prints the pull status. The pull runs on its own, so only the container ID remains.
  const pulled = run('docker', ['pull', '--quiet', image]);
  expect(pulled).toMatchObject({ code: 0 });
  const started = run('docker', ['run', '-d', '--network', 'none', image, ...args]);
  expect(started).toMatchObject({ code: 0 });
  const id = started.stdout.trim();
  try {
    for (let i = 0; i < 60; i += 1) {
      const logs = run('docker', ['logs', id]).out;
      if (logs.includes(ready)) return { ok: true, out: logs };
      const state = run('docker', ['inspect', '-f', '{{.State.Running}}', id]).out.trim();
      if (state !== 'true') return { ok: false, out: run('docker', ['logs', id]).out };
      spawnSync('sleep', ['0.5']);
    }
    return { ok: false, out: `no "${ready}" in 30 s: ${run('docker', ['logs', id]).out}` };
  } finally {
    run('docker', ['rm', '-f', id]);
  }
}

describe('tool config checks', () => {
  it('promtool check rules accepts every metrics rule file', () => {
    const files = Object.keys(stack.files).filter((p) => p.startsWith('vmalert/rules/') && !p.startsWith('vmalert/rules/logs/'));
    expect(files.length).toBeGreaterThan(0);
    const r = run('promtool', ['check', 'rules', ...files.map((f) => join(dir, f))]);
    expect(r).toMatchObject({ code: 0 });
  });

  it('promtool check config accepts the scrape config', () => {
    const r = run('promtool', ['check', 'config', '--syntax-only', join(dir, 'victoriametrics/scrape.yml')]);
    expect(r).toMatchObject({ code: 0 });
  });

  it('docker compose config accepts compose.yml with every secret set', () => {
    const r = run('docker', ['compose', '-f', join(dir, 'compose.yml'), 'config', '--quiet'], dummyEnv());
    expect(r).toMatchObject({ code: 0 });
  });

  it('docker compose config names an unset secret', () => {
    const env = dummyEnv();
    const missing = 'MON_GLITCHTIP_SECRET_KEY';
    const r = run('docker', ['compose', '-f', join(dir, 'compose.yml'), 'config', '--quiet'], { ...env, [missing]: '' });
    expect(r.code).not.toBe(0);
    expect(r.out).toContain(`${missing} is not set: lw monitoring up writes it from the secrets key GLITCHTIP_SECRET_KEY`);
  });

  it('amtool check-config accepts alertmanager.yml', () => {
    const secrets = join(dir, 'fake-secrets');
    mkdirSync(secrets, { recursive: true });
    for (const b of stack.secrets) if (b.file) writeFileSync(join(secrets, b.file), b.file.endsWith('_url') ? 'https://hooks.example.com/x' : 'x');
    const r = run('docker', ['run', '--rm', '--network', 'none', '--entrypoint', 'amtool', '-v', `${join(dir, 'alertmanager')}:/etc/alertmanager:ro`, '-v', `${secrets}:/run/secrets:ro`, DEFAULT_IMAGES.alertmanager, 'check-config', '/etc/alertmanager/alertmanager.yml']);
    expect(r).toMatchObject({ code: 0 });
  });

  it('vmalert -dryRun accepts the metrics rules and the LogsQL rules', () => {
    const mount = ['-v', `${join(dir, 'vmalert/rules')}:/etc/vmalert/rules:ro`];
    const metrics = run('docker', ['run', '--rm', '--network', 'none', ...mount, DEFAULT_IMAGES.vmalert, '-rule=/etc/vmalert/rules/*.yml', '-dryRun']);
    expect(metrics).toMatchObject({ code: 0 });
    const logs = run('docker', ['run', '--rm', '--network', 'none', ...mount, DEFAULT_IMAGES.vmalert, '-rule=/etc/vmalert/rules/logs/*.yml', '-rule.defaultRuleType=vlogs', '-dryRun']);
    expect(logs).toMatchObject({ code: 0 });
  });

  it('amtool check-config refuses a route to a receiver that does not exist', () => {
    const bad = join(dir, 'bad-alertmanager');
    mkdirSync(bad, { recursive: true });
    writeFileSync(join(bad, 'alertmanager.yml'), 'route:\n  receiver: nobody\nreceivers:\n  - name: ops\n');
    const r = run('docker', ['run', '--rm', '--network', 'none', '--entrypoint', 'amtool', '-v', `${bad}:/etc/alertmanager:ro`, DEFAULT_IMAGES.alertmanager, 'check-config', '/etc/alertmanager/alertmanager.yml']);
    expect({ failed: r.code !== 0, out: r.out }).toMatchObject({ failed: true });
  });

  it('vmalert -dryRun refuses a rule with a broken expression', () => {
    const bad = join(dir, 'bad-rules');
    mkdirSync(bad, { recursive: true });
    writeFileSync(join(bad, 'broken.yml'), 'groups:\n  - name: broken\n    rules:\n      - alert: Broken\n        expr: sum(rate(up[5m]) by\n');
    const r = run('docker', ['run', '--rm', '--network', 'none', '-v', `${bad}:/etc/vmalert/rules:ro`, DEFAULT_IMAGES.vmalert, '-rule=/etc/vmalert/rules/*.yml', '-dryRun']);
    expect({ failed: r.code !== 0, out: r.out }).toMatchObject({ failed: true });
  });

  it('victoria-metrics -dryRun accepts the scrape config with the rendered flags', () => {
    const flags = composeService('victoriametrics').command as string[];
    expect(flags).toContain('-promscrape.config=/etc/victoriametrics/scrape.yml');
    const r = run('docker', ['run', '--rm', '--network', 'none', '-v', `${join(dir, 'victoriametrics')}:/etc/victoriametrics:ro`, DEFAULT_IMAGES.victoriametrics, ...flags, '-dryRun']);
    expect(r).toMatchObject({ code: 0 });
    expect(r.out).toContain('-promscrape.config is ok');
  });

  it('victoria-metrics -dryRun refuses a scrape job that it cannot parse', () => {
    const bad = join(dir, 'bad-victoriametrics');
    mkdirSync(bad, { recursive: true });
    writeFileSync(join(bad, 'scrape.yml'), 'scrape_configs:\n  - job_name: broken\n    scrape_interval: 30x\n    static_configs:\n      - targets: ["app:3000"]\n');
    const r = run('docker', ['run', '--rm', '--network', 'none', '-v', `${bad}:/etc/victoriametrics:ro`, DEFAULT_IMAGES.victoriametrics, '-promscrape.config=/etc/victoriametrics/scrape.yml', '-dryRun']);
    expect({ failed: r.code !== 0, out: r.out }).toMatchObject({ failed: true });
    expect(r.out).toContain('cannot parse duration "30x"');
  });

  it('victoria-logs starts with the rendered flags', () => {
    const flags = composeService('victorialogs').command as string[];
    expect(flags).toEqual(expect.arrayContaining([expect.stringMatching(/^-retentionPeriod=/)]));
    const r = startsAndServes(DEFAULT_IMAGES.victorialogs, flags, 'started server at http');
    expect(r).toMatchObject({ ok: true });
    const bad = startsAndServes(DEFAULT_IMAGES.victorialogs, [...flags, '-retentionPeriod=30x'], 'started server at http');
    expect(bad).toMatchObject({ ok: false });
  });

  it('the GlitchTip settings load from the rendered environment (manage.py check)', () => {
    const env = composeService('glitchtip').environment as Record<string, string>;
    expect(env['DATABASE_URL']).toMatch(/^postgres:\/\//);
    const check = (vars: Record<string, string>) =>
      run('docker', ['run', '--rm', '--network', 'none', ...Object.entries(vars).flatMap(([k, v]) => ['-e', `${k}=${v}`]), DEFAULT_IMAGES.glitchtip, './manage.py', 'check']);
    const r = check(env);
    expect(r).toMatchObject({ code: 0 });
    expect(r.out).toContain('System check identified no issues');
    const bad = check({ ...env, GLITCHTIP_RETENTION_DAYS: 'thirty' });
    expect({ failed: bad.code !== 0, out: bad.out }).toMatchObject({ failed: true });
  });

  it('caddy validate accepts the Caddyfile', () => {
    const env = Object.entries(dummyEnv()).flatMap(([k, v]) => ['-e', `${k}=${v}`]);
    const r = run('docker', ['run', '--rm', '--network', 'none', ...env, '-v', `${join(dir, 'caddy')}:/etc/caddy:ro`, DEFAULT_IMAGES.caddy, 'caddy', 'validate', '--config', '/etc/caddy/Caddyfile', '--adapter', 'caddyfile']);
    expect(r).toMatchObject({ code: 0 });
  });
});
