// The env.toml of each framework module: it loads, a key that two modules share has one
// definition, and the merged master template passes the L1 to L7 layout check.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { parse } from 'smol-toml';
import { describe, expect, it } from 'vitest';
import { checkLayout } from '../../src/services/layout.mts';
import { loadEnvRegistry } from '../../src/services/registry.mts';
import { renderCiTemplate, renderTemplate } from '../../src/services/template.mts';

const MODULES = join(import.meta.dirname, '..', '..', '..', '..');
const FILES = readdirSync(MODULES, { withFileTypes: true })
  .filter((e) => e.isDirectory() && readdirSync(join(MODULES, e.name)).includes('env.toml'))
  .map((e) => join(MODULES, e.name, 'env.toml'))
  .sort();

describe('module env.toml files', () => {
  it('exist for the modules that read a provider key or a service URL', () => {
    const names = FILES.map((f) => f.split('/').at(-2));
    for (const m of ['db', 'cache', 'queue', 'storage', 'mail', 'payments', 'auth', 'llm', 'telegram', 'observe', 'notify', 'deploy', 'edge']) expect(names).toContain(m);
  });

  it('each load alone, with a summary, a block and the secret flag on every key', async () => {
    for (const file of FILES) {
      const reg = await loadEnvRegistry([file]);
      expect(reg.keys.length + (reg.families?.length ?? 0), file).toBeGreaterThan(0);
      // A module that reads only keys with a name part, such as ASSETS_<STORE>_ACCESS_KEY_ID, declares families only.
      const doc = parse(readFileSync(file, 'utf8')) as { keys?: Record<string, Record<string, unknown>> };
      for (const [name, fields] of Object.entries(doc.keys ?? {})) {
        const own = Object.keys(fields).filter((field) => field !== 'scope');
        expect(own.sort(), `${file} ${name}`).toEqual(['apps', 'block', 'required', 'secret', 'summary', 'type']);
      }
    }
  });

  it('give a shared key the same definition in every module', () => {
    const seen = new Map<string, { file: string; fields: unknown }>();
    const differ: string[] = [];
    for (const file of FILES) {
      const doc = parse(readFileSync(file, 'utf8')) as { keys?: Record<string, unknown> };
      for (const [name, fields] of Object.entries(doc.keys ?? {})) {
        const first = seen.get(name);
        if (first === undefined) seen.set(name, { file, fields });
        else if (!isDeepStrictEqual(fields, first.fields)) differ.push(`${name} in ${file} and ${first.file}`);
      }
    }
    expect(differ).toEqual([]);
  });

  it('merge into a master template that passes the layout check and leaves every secret blank', async () => {
    const reg = await loadEnvRegistry(FILES);
    const text = renderTemplate(reg, { secretsBlank: true });
    expect(checkLayout(text)).toEqual([]);
    for (const key of reg.keys.filter((k) => k.secret && k.scope !== 'operator')) expect(text).toContain(`\n${key.name}=\n`);
  });

  it('give the deploy, registry and network keys scope operator, and the cloud keys that the api app reads scope both', async () => {
    const reg = await loadEnvRegistry(FILES);
    const scope = (name: string) => reg.keys.find((k) => k.name === name)?.scope;
    for (const name of ['DEPLOY_SSH_KEY', 'DEPLOY_HOST_KEYS', 'GHCR_USER', 'GHCR_TOKEN', 'GHCR_READ_TOKEN', 'TAILSCALE_AUTHKEY']) expect(scope(name), name).toBe('operator');
    for (const name of ['DIGITALOCEAN_TOKEN', 'AWS_REGION', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY']) {
      expect(scope(name), name).toBe('both');
      // The status app probes these cloud accounts, so it gets the keys too.
      expect(reg.keys.find((k) => k.name === name)?.apps).toEqual(['api', 'status']);
    }
  });

  it('merge into an operator template that passes the pair example layout check and leaves every secret blank', async () => {
    const reg = await loadEnvRegistry(FILES);
    const text = renderCiTemplate(reg);
    expect(checkLayout(text, undefined, { pairExample: true })).toEqual([]);
    expect(text).toContain('\nGHCR_TOKEN=\n');
    expect(text).not.toContain('DATABASE_URL=');
  });
});
