// Services of any image: their Compose entry, and the private env file that Compose
// reads their `{env.KEY}` values from. No value of the env file goes into compose.yml.
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { ServiceConfig } from '../config.mts';
import type { ComposeService } from './compose.mts';

/** One container port of an image service and the host port on 127.0.0.1 that the run gives it. */
export interface ImagePort {
  name: string;
  container: number;
  host: number;
}

/** The keys of a service of any image. `health` is the shell command of the health check. */
export interface ImageKeys {
  ports: ImagePort[];
  env: Record<string, string>;
  containerEnv: Record<string, string>;
  volumes: Record<string, string>;
  health?: string;
}

/** `{env.KEY}` in a `containerEnv` value. */
const ENV_REF = /\{env\.([A-Za-z_][A-Za-z0-9_]*)\}/g;

/**
 * The service of a `dev.services` entry or a module manifest entry with an image. Each host port
 * starts at its container port, and `Services` takes the real one from the port registry.
 */
export function imageService(name: string, cfg: ServiceConfig, source: string): ComposeService {
  const ports = Object.entries(cfg.ports ?? {}).map(([portName, container]) => ({ name: portName, container, host: container }));
  return {
    kind: 'image',
    name,
    image: cfg.image!,
    port: ports[0]?.host ?? 0,
    when: cfg.when,
    migrate: false,
    optional: cfg.optional,
    source,
    ...(cfg.extra === undefined ? {} : { extra: cfg.extra }),
    keys: { ports, env: cfg.env ?? {}, containerEnv: cfg.containerEnv ?? {}, volumes: cfg.volumes ?? {}, ...(cfg.health ? { health: cfg.health.cmd } : {}) },
  };
}

/** A Compose string: `$` doubled, so Compose takes it as text, then quoted. */
function composeText(value: string): string {
  return JSON.stringify(value.replaceAll('$', '$$$$'));
}

/** A `containerEnv` value: `{env.KEY}` becomes `${KEY}`, which Compose fills from the env file of `--env-file`. */
function containerValue(value: string): string {
  return JSON.stringify(value.replaceAll('$', '$$$$').replace(ENV_REF, (_m, key: string) => `\${${key}}`));
}

/** The lines of one image service in compose.yml. */
export function imageServiceYaml(s: ComposeService, keys: ImageKeys): string[] {
  const lines = [`  ${s.name}:`, `    image: ${composeText(s.image)}`];
  const env = Object.entries(keys.containerEnv);
  if (env.length > 0) lines.push('    environment:', ...env.map(([k, v]) => `      ${k}: ${containerValue(v)}`));
  if (keys.ports.length > 0) lines.push('    ports:', ...keys.ports.map((p) => `      - "127.0.0.1:${p.host}:${p.container}"`));
  const volumes = Object.entries(keys.volumes);
  if (volumes.length > 0) lines.push('    volumes:', ...volumes.map(([v, path]) => `      - ${s.name}-${v}:${path}`));
  if (keys.health !== undefined) {
    lines.push('    healthcheck:', `      test: ["CMD-SHELL", ${composeText(keys.health)}]`, '      interval: 2s', '      timeout: 5s', '      retries: 30');
  }
  return lines;
}

/** The named volumes of an image service: `<name>-<volume>`. A built-in kind has `serviceSettings(...).volume`. */
export function volumeNames(s: ComposeService): string[] {
  return Object.keys(s.keys?.volumes ?? {}).map((v) => `${s.name}-${v}`);
}

/** The env file keys that the `containerEnv` values of these services name, sorted. */
export function envRefs(services: ComposeService[]): string[] {
  const keys = new Set<string>();
  for (const s of services) for (const v of Object.values(s.keys?.containerEnv ?? {})) for (const m of v.matchAll(ENV_REF)) keys.add(m[1]!);
  return [...keys].sort();
}

/**
 * Runs `fn` with a private env file (folder 0700, file 0600) that holds `keys` of `values`, then
 * deletes it. A key without a value is left out. Throws `dev.services.env` for a value that a
 * Compose env file cannot hold: a quote or a line break. The message names the key, never the value.
 */
export async function withComposeEnv<T>(values: Record<string, string>, keys: string[], fn: (file: string) => Promise<T>): Promise<T> {
  const lines: string[] = [];
  for (const key of keys) {
    const value = values[key];
    if (value === undefined) continue;
    if (/['\r\n]/.test(value)) throw new LaunchwrightError('dev.services.env', `The env file value of ${key} holds a single quote or a line break, which a Compose env file cannot hold.`, { context: { key } });
    lines.push(`${key}='${value}'\n`);
  }
  const dir = await mkdtemp(join(tmpdir(), 'lw-compose-env-'));
  try {
    await chmod(dir, 0o700);
    const file = join(dir, 'compose.env');
    await writeFile(file, lines.join(''), { mode: 0o600 });
    return await fn(file);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
