import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { BUILD_KEYS, declaredKey, EnvRegistryError, keyInEnvironment, loadEnvRegistry } from '../../../src/index.mts';
import { FAMILIES_PATH, FIXTURE_PATHS, FIXTURES } from '../../support/paths.mts';


const DECLARED = `[keys.PORT]
type = "int"
secret = false
block = "Server"
summary = "Port the server listens on"
`;

/** Writes each text to its own env.toml and returns the paths in order. */
function files(...texts: string[]): string[] {
  const root = mkdtempSync(join(tmpdir(), 'lw-env-registry-'));
  return texts.map((text, index) => {
    const path = join(root, `${index}.env.toml`);
    writeFileSync(path, text);
    return path;
  });
}

async function problems(...texts: string[]): Promise<string[]> {
  const paths = files(...texts);
  const error = await loadEnvRegistry(paths).then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(EnvRegistryError);
  return (error as EnvRegistryError).problems.map((problem) => paths.reduce((text, path, index) => text.replace(path, `<${index}>`), problem));
}

describe('loadEnvRegistry', () => {
  it('merges module files and the project file, and the project overrides a module default', async () => {
    const expected = JSON.parse(readFileSync(join(FIXTURES, 'registry', 'expected.json'), 'utf8'));
    const registry = await loadEnvRegistry(FIXTURE_PATHS);
    expect(JSON.parse(JSON.stringify(registry))).toEqual(expected);
    expect(registry.keys.map((key) => key.name)).toEqual(expected.keys.map((key: { name: string }) => key.name));
    expect(Object.keys(registry.environments.local!)).toEqual(Object.keys(expected.environments.local));
  });

  it('lists the members of each key family in the place of its block', async () => {
    const expected = JSON.parse(readFileSync(join(FIXTURES, 'registry', 'families', 'expected.json'), 'utf8'));
    const registry = await loadEnvRegistry([join(FIXTURES, 'registry', 'families', 'env.toml')]);
    expect(JSON.parse(JSON.stringify(registry))).toEqual(expected);
    expect(registry.keys.map((key) => key.name)).toEqual(expected.keys.map((key: { name: string }) => key.name));
  });

  it('declares a family member that no file lists yet', async () => {
    const registry = await loadEnvRegistry([join(FIXTURES, 'registry', 'families', 'env.toml')]);
    expect(declaredKey(registry, 'BOT_TOKEN_EAST')).toMatchObject({ name: 'BOT_TOKEN_EAST', secret: true, block: 'Bots', family: 'BOT_TOKEN_<SLUG>' });
    expect(declaredKey(registry, 'BOT_TOKEN_')).toBeUndefined();
    expect(declaredKey(registry, 'LLM_OPENAI_KEY')).toBeUndefined();
  });

  it('names a bad family name, a bad member and a member value of the wrong type', async () => {
    expect(
      await problems(
        `[families.BOT_TOKEN]\ntype = "string"\nsecret = true\nblock = "Bots"\nsummary = "x"\n\n[families."A_<X>"]\ntype = "int"\nsecret = false\nblock = "Bots"\nsummary = "y"\nmembers = ["lower"]\n`,
      ),
    ).toEqual(["<0>: family name 'BOT_TOKEN' is not UPPER_SNAKE_CASE with one <PART>", "<0>: family A_<X>: field 'members' must be a list of UPPER_SNAKE_CASE parts"]);
    expect(await problems(`[families."A_<X>"]\ntype = "int"\nsecret = false\nblock = "Bots"\nsummary = "y"\n\n[environments.local]\nA_ONE = "many"\n`)).toEqual([
      "<0>: environment 'local': key A_ONE: value does not match type 'int'",
    ]);
  });

  it('keeps the scope that a later file sets, and leaves it unset when no file names it', async () => {
    expect((await loadEnvRegistry(files(DECLARED, '[keys.PORT]\nscope = "both"\n'))).keys[0]?.scope).toBe('both');
    expect((await loadEnvRegistry(files(DECLARED))).keys[0]).not.toHaveProperty('scope');
  });

  it('refuses a scope outside app, operator, both and tool', async () => {
    expect(await problems(`${DECLARED}scope = "ci"\n`)).toEqual(["<0>: key PORT: field 'scope' must be one of app, operator, both, tool"]);
  });

  it('accepts scope tool on a key and on a family, and gives each member the family scope', async () => {
    const family = '[families."ASSETS_<STORE>_ACCESS_KEY_ID"]\ntype = "string"\nsecret = true\nblock = "Assets"\nsummary = "Access key of a store"\nscope = "tool"\nmembers = ["GL"]\n';
    const registry = await loadEnvRegistry(files(`${DECLARED}scope = "tool"\n\n${family}`));
    expect(registry.keys.map((k) => [k.name, k.scope])).toEqual([
      ['PORT', 'tool'],
      ['ASSETS_GL_ACCESS_KEY_ID', 'tool'],
    ]);
    expect(declaredKey(registry, 'ASSETS_SEED_ACCESS_KEY_ID')?.scope).toBe('tool');
  });

  it('lets the project file scope win over the tool scope of a module file, both ways', async () => {
    expect((await loadEnvRegistry(files(`${DECLARED}scope = "tool"\n`, '[keys.PORT]\nscope = "app"\n'))).keys[0]?.scope).toBe('app');
    expect((await loadEnvRegistry(files(DECLARED, '[keys.PORT]\nscope = "tool"\n'))).keys[0]?.scope).toBe('tool');
  });

  it('gives required the default false', async () => {
    const registry = await loadEnvRegistry(files(DECLARED));
    expect(registry.keys[0]).toEqual({ name: 'PORT', type: 'int', secret: false, required: false, summary: 'Port the server listens on', block: 'Server' });
  });

  it('names the file and the position when the TOML is not valid, never the source text', async () => {
    expect(await problems('[keys.PORT\n')).toEqual(['<0>: not valid TOML: line 1, column 11']);
    const found = await problems('[environments.local]\nTOKEN = "secret-value-0" junk\n');
    expect(found).toEqual(['<0>: not valid TOML: line 2, column 26']);
  });

  it('rejects an unknown table, an unknown field and a bad key name', async () => {
    expect(await problems(`${DECLARED}color = "red"\n\n[extra]\nA = "1"\n\n[keys.lower_case]\ntype = "int"\n`)).toEqual([
      "<0>: unknown top-level table 'extra'",
      "<0>: key PORT: unknown field 'color'",
      "<0>: key name 'lower_case' is not UPPER_SNAKE_CASE",
    ]);
  });

  it('rejects a field of the wrong type', async () => {
    expect(await problems('[keys.PORT]\ntype = "number"\nsecret = "no"\nrequired = 1\napps = "api"\nsummary = ["x"]\nblock = 3\n')).toEqual([
      "<0>: key PORT: field 'type' must be one of string, int, bool, url, enum, json, float, decimal, path",
      "<0>: key PORT: field 'secret' must be a boolean",
      "<0>: key PORT: field 'required' must be a boolean",
      "<0>: key PORT: field 'apps' must be a list of app names",
      "<0>: key PORT: field 'summary' must be one line of text",
      "<0>: key PORT: field 'block' must be a string",
    ]);
  });

  it('accepts an app process in an apps list and refuses a deeper name', async () => {
    const registry = await loadEnvRegistry(files(`${DECLARED}apps = ["admin", "reports.worker"]\n`));
    expect(registry.keys[0]?.apps).toEqual(['admin', 'reports.worker']);
    expect(await problems(`${DECLARED}apps = ["a.b.c"]\n`)).toEqual(["<0>: key PORT: field 'apps' must be a list of app names"]);
  });

  it('rejects a block title that breaks L1', async () => {
    expect(await problems(DECLARED.replace('"Server"', '"Server:"'))).toEqual([
      "<0>: key PORT: field 'block': the header title ends in a colon",
    ]);
  });

  it('names a missing field after the merge, at the file that declared the key', async () => {
    expect(await problems('[keys.PORT]\ntype = "int"\nblock = "Server"\n', '[keys.PORT]\nrequired = true\n')).toEqual([
      "<0>: key PORT: missing field 'secret'",
      "<0>: key PORT: missing field 'summary'",
    ]);
  });

  it('checks enum lists and defaults against the type, and never prints the value', async () => {
    const found = await problems(
      `${DECLARED}default = "secret-value-1"\n\n[keys.MODE]\ntype = "enum"\nsecret = false\nblock = "Server"\nsummary = "Mode"\n\n` +
        '[keys.FLAG]\ntype = "bool"\nsecret = false\nblock = "Server"\nsummary = "Flag"\nenum = ["a"]\n',
    );
    expect(found).toEqual([
      "<0>: key PORT: default does not match type 'int'",
      "<0>: key MODE: type 'enum' needs a non-empty 'enum' list",
      "<0>: key FLAG: field 'enum' is set but the type is 'bool'",
    ]);
    expect(found.join('\n')).not.toContain('secret-value-1');
  });

  it('checks an example against the type like a default, and never prints the value', async () => {
    const found = await problems(`${DECLARED}default = "8080"\nexample = "secret-value-3"\n`);
    expect(found).toEqual(["<0>: key PORT: example does not match type 'int'"]);
    expect(found.join('\n')).not.toContain('secret-value-3');
  });

  it('refuses an example of more than one line and a launcher that is not a boolean', async () => {
    expect(await problems(`${DECLARED}example = """a\nb"""\nlauncher = "yes"\n`)).toEqual([
      "<0>: key PORT: field 'example' must be one line of text",
      "<0>: key PORT: field 'launcher' must be a boolean",
    ]);
  });

  it('refuses a key or a family that is both required and set by a launcher', async () => {
    const family = '[families."SHARD_<N>_PORT"]\ntype = "int"\nsecret = false\nblock = "Shards"\nsummary = "s"\nrequired = true\nlauncher = true\n';
    expect(await problems(`${DECLARED}required = true\nlauncher = true\n\n${family}`)).toEqual([
      "<0>: key PORT: 'required' and 'launcher' cannot both be true: no env file holds a launcher key",
      "<0>: family SHARD_<N>_PORT: 'required' and 'launcher' cannot both be true: no env file holds a launcher key",
    ]);
  });

  it('gives a family member the example and the launcher flag of its family', async () => {
    const registry = await loadEnvRegistry(files('[families."SHARD_<N>_PORT"]\ntype = "int"\nsecret = false\nblock = "Shards"\nsummary = "s"\nexample = "7000"\nlauncher = true\n'));
    expect(declaredKey(registry, 'SHARD_EU_PORT')).toMatchObject({ example: '7000', launcher: true, family: 'SHARD_<N>_PORT' });
  });

  it('keeps the environments list of a key, and a family member takes the list of its family', async () => {
    const registry = await loadEnvRegistry(FIXTURE_PATHS);
    const rate = registry.keys.find((k) => k.name === 'LOG_SAMPLE_RATE')!;
    expect(rate.environments).toEqual(['local', 'staging']);
    expect([keyInEnvironment(rate, 'staging'), keyInEnvironment(rate, 'production')]).toEqual([true, false]);
    expect(keyInEnvironment(registry.keys.find((k) => k.name === 'LOG_JSON')!, 'production')).toBe(true);
    const families = await loadEnvRegistry([FAMILIES_PATH]);
    expect(declaredKey(families, 'LLM_ANTHROPIC_API_KEY')?.environments).toEqual(['local', 'production']);
  });

  it('refuses an environments field that is not a non-empty list of environment names', async () => {
    const message = "<0>: key PORT: field 'environments' must be a non-empty list of environment names";
    for (const value of ['"production"', '[]', '["Production"]', '[1]']) expect(await problems(`${DECLARED}environments = ${value}\n`), value).toEqual([message]);
  });

  it('refuses a value in an environment that the environments list of the key or its family leaves out, and never prints the value', async () => {
    const family = '[families."SHARD_<N>_URL"]\ntype = "string"\nsecret = true\nblock = "Shards"\nsummary = "s"\nenvironments = ["production"]\n';
    const found = await problems(`${DECLARED}environments = ["production", "staging"]\n\n${family}`, '[environments.local]\nPORT = "secret-value-4"\nSHARD_EU_URL = "secret-value-5"\n\n[environments.staging]\nPORT = "8080"\n');
    expect(found).toEqual([
      "<1>: environment 'local': key PORT: its 'environments' list leaves out this environment",
      "<1>: environment 'local': key SHARD_EU_URL: its 'environments' list leaves out this environment",
    ]);
    expect(found.join('\n')).not.toMatch(/secret-value-[45]/);
  });

  it('rejects an environment value for an undeclared key or of the wrong type, and never prints the value', async () => {
    const found = await problems(DECLARED, '[environments.local]\nPORT = "secret-value-2"\nOTHER = "x"\n\n[environments.ci]\nPORT = 80\n');
    expect(found).toEqual([
      "<1>: environment 'local': key PORT: value does not match type 'int'",
      "<1>: environment 'local': key OTHER is not declared in any env.toml",
      "<1>: environment 'ci': key PORT: value must be a string",
    ]);
    expect(found.join('\n')).not.toContain('secret-value-2');
  });

  it('accepts an empty value for every type', async () => {
    const registry = await loadEnvRegistry(files(DECLARED, '[environments.local]\nPORT = ""\n'));
    expect(registry.environments).toEqual({ local: { PORT: '' } });
  });

  it('rejects a value of more than one line', async () => {
    expect(await problems(DECLARED.replace('"int"', '"string"'), '[environments.local]\nPORT = """a\nb"""\n')).toEqual([
      "<1>: environment 'local': key PORT: value must be one line",
    ]);
  });

  it('checks url and json values', async () => {
    const url = '[keys.U]\ntype = "url"\nsecret = false\nblock = "Server"\nsummary = "U"\n';
    const json = '[keys.J]\ntype = "json"\nsecret = false\nblock = "Server"\nsummary = "J"\n';
    expect(await problems(url + json, '[environments.local]\nU = "localhost"\nJ = "NaN"\n')).toEqual([
      "<1>: environment 'local': key U: value does not match type 'url'",
      "<1>: environment 'local': key J: value does not match type 'json'",
    ]);
  });

  it('accepts float, decimal and path values and refuses a bad number', async () => {
    const keys = ['F:float', 'D:decimal', 'P:path']
      .map((entry) => entry.split(':'))
      .map(([name, type]) => `[keys.${name}]\ntype = "${type}"\nsecret = false\nblock = "Server"\nsummary = "${name}"\n`)
      .join('');
    const reg = await loadEnvRegistry(files(keys, '[environments.local]\nF = "-1.5e3"\nD = "10.25"\nP = "data/cache"\n'));
    expect(reg.environments.local).toEqual({ F: '-1.5e3', D: '10.25', P: 'data/cache' });
    expect(await problems(keys, '[environments.local]\nF = "inf"\nD = "1e3"\n')).toEqual([
      "<1>: environment 'local': key F: value does not match type 'float'",
      "<1>: environment 'local': key D: value does not match type 'decimal'",
    ]);
  });

  it('names the file that cannot be read', async () => {
    const missing = join(tmpdir(), 'lw-env-missing', 'env.toml');
    const error = await loadEnvRegistry([missing]).catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(EnvRegistryError);
    expect((error as EnvRegistryError).problems).toEqual([`${missing}: cannot read the file`]);
    expect((error as Error).cause).toBeDefined();
    expect(error).toBeInstanceOf(LaunchwrightError);
    expect(error).toMatchObject({ name: 'EnvRegistryError', code: 'env.registry.invalid', context: { problems: [`${missing}: cannot read the file`] } });
  });

  it('refuses a declaration of a stamp build key such as LW_RELEASE', async () => {
    expect(BUILD_KEYS).toEqual(['LW_VERSION', 'LW_RELEASE', 'LW_COMMIT', 'LW_BUILT_AT']);
    expect(await problems(DECLARED.replace('PORT', 'LW_RELEASE'))).toEqual(['<0>: key LW_RELEASE is a build key; the build sets it, no env file']);
  });
});
