// The source rules of the ui entries: every catalog key that a screen uses exists, and the ui
// entries import nothing from the kernel, the server or Node.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AUTH_MESSAGES_EN, type AuthCatalog } from '../../src/ui/index.mts';

const UI = resolve(import.meta.dirname, '../../src/ui');

function leaves(catalog: AuthCatalog, prefix = 'auth'): Map<string, string> {
  const out = new Map<string, string>();
  for (const [k, v] of Object.entries(catalog)) {
    if (typeof v === 'string') out.set(`${prefix}.${k}`, v);
    else for (const [kk, vv] of leaves(v, `${prefix}.${k}`)) out.set(kk, vv);
  }
  return out;
}

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));
}

describe('the auth catalog and the screens', () => {
  const keys = leaves(AUTH_MESSAGES_EN);

  it('has every key that the screens use, and no key that they do not use', () => {
    const source = files(UI)
      .filter((f) => /\.(mts|tsx)$/.test(f))
      .map((f) => readFileSync(f, 'utf8'))
      .join('\n');
    const used = new Set([...source.matchAll(/'(auth\.(?:common|signIn|code|link|totpSetup|totpChallenge|recovery|sessions|devices|identities|linkConfirm|accounts|activity|reset|invite|impersonation|errors)\.[A-Za-z]+)'/g)].map((m) => m[1] as string));
    expect([...used].filter((k) => !keys.has(k))).toEqual([]);
    expect([...keys.keys()].filter((k) => !used.has(k))).toEqual([]);
  });
});

describe('browser safety of the ui entries', () => {
  const ALLOWED = new Set(['solid-js', 'react', '@launchwrighthq/ui/solid', '@launchwrighthq/ui/react', 'intl-messageformat', 'qrcode-generator']);

  function graph(entry: string, seen = new Set<string>()): { files: Set<string>; bare: Set<string> } {
    const bare = new Set<string>();
    const walk = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(/(?:import|export)\s[^'"]*?from\s+'([^']+)'/g)) {
        const spec = m[1] as string;
        if (spec.startsWith('.')) walk(resolve(dirname(file), spec));
        else bare.add(spec);
      }
    };
    walk(entry);
    return { files: seen, bare };
  }

  it.each(['index.mts', 'services/solid/index.mts', 'services/react/index.mts'])('%s imports no kernel, server or Node module', (entry) => {
    const { files, bare } = graph(join(UI, entry));
    expect([...bare].filter((s) => !ALLOWED.has(s))).toEqual([]);
    expect([...files].map((f) => relative(UI, f)).filter((f) => f.startsWith('..'))).toEqual([]);
  });
});
