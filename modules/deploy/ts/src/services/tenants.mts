import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { pathKind } from '@launchwrighthq/kernel/fs';

/** The file whose presence turns a tenant on in one environment. Only `lw deploy tenant enable` writes it. */
export const ACTIVE_FILE = 'active';
const SLUG = /^[a-z0-9][a-z0-9-]*$/;
const ENV = /^[a-z0-9][a-z0-9_-]*$/;

export interface TenantFolder {
  slug: string;
  env: string;
  path: string;
  active: boolean;
  /** Why an `active` file does not count, when it does not. */
  problem?: string;
}

/** The tenants folder of a project: `deploy/tenants`. */
export function tenantsDir(root: string): string {
  return join(root, 'deploy', 'tenants');
}

/** The text of an `active` file. It names its own folder, so a copied file does not turn on another tenant. */
export function activeText(slug: string, env: string, at: Date): string {
  return `written by lw deploy tenant enable\nslug=${slug}\nenv=${env}\nat=${at.toISOString()}\n`;
}

async function readActive(dir: string, slug: string, env: string): Promise<{ active: boolean; problem?: string }> {
  let text: string;
  try {
    text = await readFile(join(dir, ACTIVE_FILE), 'utf8');
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return { active: false };
    throw new LaunchwrightError('deploy.tenant.read', `cannot read ${join(dir, ACTIVE_FILE)}`, { cause, context: { slug, env } });
  }
  const lines = text.split('\n');
  if (lines[0] !== 'written by lw deploy tenant enable' || lines[1] !== `slug=${slug}` || lines[2] !== `env=${env}` || !/^at=\d{4}-/.test(lines[3] ?? '')) {
    return { active: false, problem: `${join(dir, ACTIVE_FILE)} was not written by lw deploy tenant enable for ${slug}/${env}` };
  }
  return { active: true };
}

/** Every tenant folder `deploy/tenants/<slug>/<env>/`, sorted, with its active state. */
export async function listTenants(root: string, env?: string): Promise<TenantFolder[]> {
  const base = tenantsDir(root);
  if ((await pathKind(base)) !== 'dir') return [];
  const out: TenantFolder[] = [];
  for (const slug of (await readdir(base)).sort()) {
    if (!SLUG.test(slug) || (await pathKind(join(base, slug))) !== 'dir') continue;
    for (const e of (await readdir(join(base, slug))).sort()) {
      if (!ENV.test(e) || (env !== undefined && e !== env)) continue;
      const path = join(base, slug, e);
      if ((await pathKind(path)) !== 'dir') continue;
      out.push({ slug, env: e, path, ...(await readActive(path, slug, e)) });
    }
  }
  return out;
}

/** The slugs that are on in one environment. */
export async function activeTenants(root: string, env: string): Promise<string[]> {
  return (await listTenants(root, env)).filter((t) => t.active).map((t) => t.slug);
}

/**
 * Turns a tenant on or off in one environment: writes or removes its `active` file. The folder
 * must exist, so a typo cannot create a tenant. Throws `deploy.tenant.unknown` otherwise.
 */
export async function setTenantActive(root: string, slug: string, env: string, on: boolean, now: Date = systemClock.date()): Promise<TenantFolder> {
  if (!SLUG.test(slug) || !ENV.test(env)) {
    throw new LaunchwrightError('deploy.tenant.name', `tenant ${slug} or env ${env} is not a valid name`, { context: { slug, env } });
  }
  const path = join(tenantsDir(root), slug, env);
  if ((await pathKind(path)) !== 'dir') {
    throw new LaunchwrightError('deploy.tenant.unknown', `no tenant folder ${path}. Commit the folder first.`, { context: { slug, env, path } });
  }
  if (on) {
    await mkdir(path, { recursive: true });
    await writeFile(join(path, ACTIVE_FILE), activeText(slug, env, now));
  } else {
    await rm(join(path, ACTIVE_FILE), { force: true });
  }
  return { slug, env, path, active: on };
}
