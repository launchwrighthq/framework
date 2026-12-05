// lw env keys, diff, push and pull with the fake secret store of the secrets module, and the env
// engine calls of get, set and slice with a fake engine.
import { existsSync, mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sha256 } from '@launchwrighthq/kernel/fs';
import { FakeSecretsDriver } from '@launchwrighthq/secrets';
import { describe, expect, it } from 'vitest';
import { parseEnvText, quoteValue } from '../../../src/services/envfile.mts';
import { fakeEngine, LOCAL, MAIL_KEY, project, run, TOKEN } from '../../support/env-project.mts';

const fileHash = (path: string): string => sha256(readFileSync(path));

describe('env file values', () => {
  it('quotes a value so that the parser reads it back unchanged', () => {
    for (const value of ['plain', 'a b', 'x # y', "it's", `both ' and " $HOME \\n`, '']) {
      expect(parseEnvText(`K=${quoteValue(value)}\n`)).toEqual({ K: value });
    }
  });
});

describe('lw env keys', () => {
  it('lists every key with type, secret, required and apps', async () => {
    const { code, out } = await run(['keys'], project());
    expect(code).toBe(0);
    expect(out).toEqual([
      'APP_URL url plain required apps=all',
      'API_TOKEN string secret optional apps=api',
      'MAILGUN_API_KEY string secret optional apps=api',
      'WORKERS int plain optional apps=all',
    ]);
  });

  it('lists only the keys of one app with --app', async () => {
    const { out } = await run(['keys', '--app', 'client'], project());
    expect(out).toEqual(['APP_URL url plain required apps=all', 'WORKERS int plain optional apps=all']);
  });

  it('reads the env.toml files of the config section env', async () => {
    const dir = project();
    writeFileSync(join(dir, 'extra.toml'), '[keys.EXTRA]\ntype = "string"\nsecret = false\nblock = "Extra"\nsummary = "x"\n');
    const { out } = await run(['keys'], dir, { config: { env: { files: ['env.toml', 'extra.toml'] } } });
    expect(out.at(-1)).toBe('EXTRA string plain optional apps=all');
  });
});

describe('lw env get and set', () => {
  const engineArgs = (dir: string, ...args: string[]): string[] => ['--root', dir, '--declarations', join(dir, 'env.toml'), ...args];

  it('get asks the env engine for the masked value of the resolved file', async () => {
    const dir = project({ '.env.local': LOCAL });
    const engine = fakeEngine({ code: 0, stdout: 'API_TOKEN in .env.local: set, 23 chars, sha256:0a1b2c3d\n', stderr: '' });
    const result = await run(['get', 'API_TOKEN', '--file', '.env.local'], dir, { engine });
    expect(result).toMatchObject({ code: 0, out: ['API_TOKEN in .env.local: set, 23 chars, sha256:0a1b2c3d'] });
    expect(engine.calls).toEqual([{ args: engineArgs(dir, 'get', 'API_TOKEN', join(dir, '.env.local')), input: undefined }]);
  });

  it('get --reveal asks the env engine for the value of the resolved file', async () => {
    const dir = project({ '.env.local': LOCAL });
    const engine = fakeEngine({ code: 0, stdout: 'engine output\n', stderr: '' });
    const result = await run(['get', 'API_TOKEN', '--reveal'], dir, { engine });
    expect(result).toMatchObject({ code: 0, out: ['engine output'] });
    expect(engine.calls).toEqual([{ args: engineArgs(dir, 'get', 'API_TOKEN', join(dir, '.env.local'), '--reveal'), input: undefined }]);
  });

  it('refuses a --file or --env outside the guarded env files of the project root', async () => {
    const dir = project({ '.env.local': LOCAL, 'notes.txt': `API_TOKEN=${TOKEN}\n` });
    const engine = fakeEngine({ code: 0, stdout: '', stderr: '' });
    for (const file of ['notes.txt', '../.env.local', '/tmp/.env.local', '.env.example', '.env.ci.example', 'env.local']) {
      const result = await run(['get', 'API_TOKEN', '--file', file], dir, { engine });
      expect(result.code).toBe(1);
      expect(result.err[0]).toBe(`--file must name a .env or .env.NAME file inside the project root ${dir}, never a .example file, not ${file}`);
    }
    expect((await run(['get', 'API_TOKEN', '--env', 'example'], dir, { engine })).code).toBe(1);
    expect((await run(['get', 'API_TOKEN', '--env', '../x'], dir, { engine })).code).toBe(1);
    expect(engine.calls).toEqual([]);
  });

  it('get takes exactly one key', async () => {
    const engine = fakeEngine({ code: 0, stdout: '', stderr: '' });
    const result = await run(['get', 'APP_URL', 'API_TOKEN'], project({ '.env.local': LOCAL }), { engine });
    expect(result.code).toBe(2);
    expect(result.all).not.toContain(TOKEN);
    expect(engine.calls).toEqual([]);
  });

  it('set gives the env engine the key, the resolved file and the value on standard input', async () => {
    const dir = project({ '.env.local': LOCAL });
    const engine = fakeEngine({ code: 0, stdout: 'set WORKERS in .env.local (added)\n', stderr: '' });
    const result = await run(['set', 'WORKERS', '4'], dir, { engine });
    expect(result).toMatchObject({ code: 0, out: ['set WORKERS in .env.local (added)'] });
    expect(engine.calls).toEqual([{ args: engineArgs(dir, 'set', 'WORKERS', join(dir, '.env.local'), '--stdin'), input: '4\n' }]);
  });

  it('set reads the value from standard input with - or no VALUE, and puts it in no argument', async () => {
    const dir = project();
    const stdin = async (): Promise<string> => `${TOKEN}\n`;
    const engine = fakeEngine({ code: 0, stdout: '', stderr: '' });
    const result = await run(['set', 'API_TOKEN', '--env', 'staging'], dir, { readStdin: stdin, engine });
    expect(result.code).toBe(0);
    expect(engine.calls[0]!.input).toBe(`${TOKEN}\n`);
    expect(engine.calls[0]!.args.join(' ')).not.toContain(TOKEN);
    expect(engine.calls[0]!.args).toContain(join(dir, '.env.staging'));
  });
});

describe('lw env slice', () => {
  it('gives the env engine the app, the env file, the environment and the --out file', async () => {
    const dir = project({ '.env.local': LOCAL });
    const engine = fakeEngine({ code: 0, stdout: 'wrote 4 keys of app api to .env.api\n', stderr: '' });
    const result = await run(['slice', 'api', '--out', '.env.api'], dir, { engine });
    expect(result).toMatchObject({ code: 0, out: ['wrote 4 keys of app api to .env.api'] });
    expect(engine.calls).toEqual([
      { args: ['--root', dir, '--declarations', join(dir, 'env.toml'), 'slice', 'api', join(dir, '.env.local'), '--environment', 'local', '--to', join(dir, '.env.api')], input: undefined },
    ]);
  });

  it('refuses an --out outside the guarded env files of the project root, and a symbolic link', async () => {
    const dir = project({ '.env.local': LOCAL });
    const engine = fakeEngine({ code: 0, stdout: '', stderr: '' });
    const outside = mkdtempSync(join(tmpdir(), 'lw-env-outside-'));
    symlinkSync(join(outside, 'leak'), join(dir, '.env.link'));
    for (const out of ['notes.txt', 'api.env', join(outside, '.env.api'), '../.env.api', '.env.example']) {
      const result = await run(['slice', 'api', '--out', out], dir, { engine });
      expect(result).toMatchObject({ code: 1, err: [`--out must name a .env or .env.NAME file inside the project root ${dir}, never a .example file, not ${out}`] });
    }
    expect(await run(['slice', 'api', '--out', '.env.link'], dir, { engine })).toMatchObject({ code: 1, err: ['--out .env.link is a symbolic link; name the file itself'] });
    expect(engine.calls).toEqual([]);
    expect(existsSync(join(outside, 'leak'))).toBe(false);
  });
});

describe('lw env push, pull and diff through a SecretsDriver', () => {
  it('push sends the secret keys, writes the env-drift marker and prints no value', async () => {
    const dir = project({ '.env.production': LOCAL });
    const store = new FakeSecretsDriver({ values: { MAILGUN_API_KEY: MAIL_KEY } });
    const result = await run(['push', '--env', 'production'], dir, { secretStore: () => store });
    expect(result.code).toBe(0);
    expect(result.out).toEqual(['pushed API_TOKEN', 'unchanged MAILGUN_API_KEY', `pushed 1 keys from ${join(dir, '.env.production')} to the fake store, 1 unchanged`]);
    expect(result.all).not.toContain(TOKEN);
    expect(result.all).not.toContain(MAIL_KEY);
    expect(await store.get('API_TOKEN')).toBe(TOKEN);
    expect(await store.get('APP_URL')).toBeUndefined();
    const marker = join(dir, '.env.production.pushed-secrets');
    expect(readFileSync(marker, 'utf8').trim()).toBe(fileHash(join(dir, '.env.production')));
  });

  it('push --all also sends the plain keys; --dry-run writes nothing; --marker names the marker', async () => {
    const dir = project({ '.env.production': LOCAL });
    const store = new FakeSecretsDriver();
    const dry = await run(['push', '--env', 'production', '--all', '--dry-run'], dir, { secretStore: () => store });
    expect(dry.out.slice(0, 3)).toEqual(['would push APP_URL', 'would push API_TOKEN', 'would push MAILGUN_API_KEY']);
    expect(await store.list('')).toEqual([]);
    await run(['push', '--env', 'production', '--all', '--marker', 'backend'], dir, { secretStore: () => store });
    expect(await store.list('')).toEqual(['API_TOKEN', 'APP_URL', 'MAILGUN_API_KEY']);
    expect(readFileSync(join(dir, '.env.production.pushed-backend'), 'utf8').trim()).toBe(fileHash(join(dir, '.env.production')));
  });

  it('push --env ci sends every key of the file, plain and environment keys included', async () => {
    const dir = project({ '.env.ci': `# App\nAPP_URL=http://ci.test\nAPI_TOKEN=${TOKEN}\nAPI_TOKEN_STAGING=${TOKEN}-staging\n` });
    const store = new FakeSecretsDriver();
    const result = await run(['push', '--env', 'ci'], dir, { secretStore: () => store });
    expect(result.code).toBe(0);
    expect(result.err).toEqual([]);
    expect(await store.list('')).toEqual(['API_TOKEN', 'API_TOKEN_STAGING', 'APP_URL']);
    expect(await store.get('API_TOKEN_STAGING')).toBe(`${TOKEN}-staging`);
    expect(result.all).not.toContain(TOKEN);
  });

  it('push picks the store by --store and refuses a store without the capability write', async () => {
    const dir = project({ '.env.local': LOCAL });
    const names: Array<string | undefined> = [];
    const readOnly = { name: 'file', get: async (): Promise<undefined> => undefined };
    const run1 = run(['push', '--store', 'file'], dir, {
      secretStore: (name) => {
        names.push(name);
        return readOnly;
      },
    });
    await expect(run1).rejects.toMatchObject({ code: 'env.store.readonly' });
    expect(names).toEqual(['file']);
  });

  it('push, pull and diff need the secrets module', async () => {
    const dir = project({ '.env.local': LOCAL });
    for (const sub of ['push', 'pull', 'diff']) {
      expect(await run([sub], dir)).toMatchObject({ code: 1, err: ['lw env needs the secrets module for this subcommand; run lw add secrets'] });
    }
  });

  it('pull writes the secret keys of the store into the env file and keeps the other keys', async () => {
    const dir = project({ '.env.production': '# App\nAPP_URL=https://shop.test\nAPI_TOKEN=old\n' });
    const store = new FakeSecretsDriver({ values: { API_TOKEN: TOKEN } });
    const result = await run(['pull', '--env', 'production'], dir, { secretStore: () => store });
    expect(result.code).toBe(0);
    expect(result.out).toEqual(['pulled API_TOKEN', 'not in the store MAILGUN_API_KEY', `pulled 1 keys from the fake store into ${join(dir, '.env.production')}`]);
    expect(result.all).not.toContain(TOKEN);
    const file = join(dir, '.env.production');
    expect(readFileSync(file, 'utf8')).toBe(`# App\nAPP_URL=https://shop.test\nAPI_TOKEN=${TOKEN}\n`);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(readFileSync(`${file}.pushed-secrets`, 'utf8').trim()).toBe(fileHash(file));
  });

  it('diff names each key whose value differs and exits 1, then 0 after a push', async () => {
    const dir = project({ '.env.production': LOCAL });
    const store = new FakeSecretsDriver({ values: { MAILGUN_API_KEY: 'other', APP_URL: 'https://x.test' } });
    const opts = { secretStore: () => store };
    const before = await run(['diff', '--env', 'production'], dir, opts);
    expect(before).toMatchObject({ code: 1, out: ['API_TOKEN: only in the file', 'MAILGUN_API_KEY: differs'] });
    expect(before.all).not.toContain('other');
    const all = await run(['diff', '--env', 'production', '--all'], dir, opts);
    expect(all.out).toEqual(['APP_URL: differs', 'API_TOKEN: only in the file', 'MAILGUN_API_KEY: differs']);
    await run(['push', '--env', 'production'], dir, opts);
    expect(await run(['diff', '--env', 'production'], dir, opts)).toMatchObject({ code: 0, out: [`${join(dir, '.env.production')} and the fake store hold the same values`] });
    await store.set('WORKERS', '9');
    expect((await run(['diff', '--env', 'production', '--all'], dir, opts)).out).toContain('WORKERS: only in the store');
  });

  it('prints the usage and exits 2 for an unknown option', async () => {
    const result = await run(['push', '--force'], project());
    expect(result.code).toBe(2);
    expect(result.err.some((line) => line.startsWith('usage: lw env'))).toBe(true);
  });
});
