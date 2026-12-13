import { mkdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { childEnv, envFilePath, envName, parseEnvText, readEnvFile, SliceDir, surfaceValues } from '../../../src/index.mts';
import { projectRegistry } from '../../../src/services/envfiles.mts';
import { PRIVATE_DIR_MODE, PRIVATE_FILE_MODE } from '../../support/host.mts';
import { rejection } from '../../support/process.mts';
import { FIXTURE, tempDir } from '../../support/project.mts';

const files = { local: '.env.local', named: '.env.local-{name}' };

describe('env file of a run', () => {
  it('maps the env name to the file', () => {
    expect(envFilePath('/p', files, undefined)).toBe(join('/p', '.env.local'));
    expect(envFilePath('/p', files, 'local')).toBe(join('/p', '.env.local'));
    expect(envFilePath('/p', files, 'staging')).toBe(join('/p', '.env.local-staging'));
    expect(envFilePath('/p', { local: '.env', named: '.env.{name}' }, 'staging')).toBe(join('/p', '.env.staging'));
    expect(envName(undefined)).toBe('local');
    expect(envName('staging')).toBe('staging');
  });

  it('refuses an env name that could leave the folder', () => {
    expect(() => envFilePath('/p', files, '../x')).toThrow(/not valid/);
  });

  it('parses KEY=value lines: last wins, quotes go, comments and other lines are skipped', () => {
    expect(parseEnvText('# c\nA=1\nB="two words"\nexport C=\'3\'\nA=4\nnot a line\n')).toEqual({ A: '4', B: 'two words', C: '3' });
  });

  it('gives no values for a missing local file and fails for a missing named file', async () => {
    expect(await readEnvFile('/nonexistent/.env.local', false)).toEqual({});
    const err = await rejection(readEnvFile('/nonexistent/.env.local-x', true));
    expect(err.code).toBe('dev.env.missing');
  });
});

describe('env slices', () => {
  it('gives a surface only the keys of its app in env.toml', async () => {
    const registry = await projectRegistry(FIXTURE, {});
    const values = await readEnvFile(join(FIXTURE, 'fixture.env'), true);
    expect(Object.keys(surfaceValues(registry, 'api', 'api', values))).toEqual(['DATABASE_URL', 'API_SECRET', 'SHARED_FLAG']);
    expect(surfaceValues(registry, 'web', 'web', values)).toEqual({ WEB_TITLE: 'Fixture web', SHARED_FLAG: 'true' });
    expect(Object.keys(surfaceValues(registry, 'admin', undefined, values))).toEqual(['DATABASE_URL', 'API_SECRET', 'WEB_TITLE', 'SHARED_FLAG']);
  });

  it('fails without env.toml when a surface asks for a slice', async () => {
    expect(await projectRegistry('/nonexistent', {})).toBeNull();
    expect(() => surfaceValues(null, 'api', 'api', {})).toThrow(/no env.toml/);
  });

  it('removes an exported env file key that the slice leaves out', () => {
    const env = childEnv({ PATH: '/bin', API_SECRET: 'exported', OTHER: 'x' }, { API_SECRET: 's', WEB_TITLE: 't' }, { WEB_TITLE: 't' }, { PORT: '1' });
    expect(env).toEqual({ PATH: '/bin', OTHER: 'x', WEB_TITLE: 't', PORT: '1' });
  });

  it('puts the .venv/bin folder of the project first on PATH when it exists', async () => {
    const root = await tempDir();
    expect(childEnv({ PATH: '/bin' }, {}, {}, {}, root, undefined, 'linux').PATH).toBe('/bin');
    await mkdir(join(root, '.venv', 'bin'), { recursive: true });
    expect(childEnv({ PATH: '/bin' }, {}, {}, {}, root, undefined, 'linux').PATH).toBe(`${join(root, '.venv', 'bin')}:/bin`);
  });

  it('puts the .venv Scripts folder first on the Path variable that win32 gives', async () => {
    const root = await tempDir();
    await mkdir(join(root, '.venv', 'Scripts'), { recursive: true });
    expect(childEnv({ Path: 'C:\\Windows' }, {}, {}, {}, root, undefined, 'win32')).toEqual({ Path: `${join(root, '.venv', 'Scripts')};C:\\Windows` });
  });

  it('puts the node_modules/.bin folders of the surface and the project before the .venv/bin folder', async () => {
    const root = await tempDir();
    const app = join(root, 'apps', 'web');
    const folders = [join(app, 'node_modules', '.bin'), join(root, 'node_modules', '.bin'), join(root, '.venv', 'bin')];
    for (const folder of folders) await mkdir(folder, { recursive: true });
    expect(childEnv({ PATH: '/bin' }, {}, {}, {}, root, app, 'linux').PATH).toBe([...folders, '/bin'].join(':'));
    // The surface folder of a surface that runs in the project root adds no second copy.
    expect(childEnv({}, {}, {}, {}, root, root, 'linux').PATH).toBe(folders.slice(1).join(':'));
  });

  it('writes each slice to a 0600 file in a 0700 folder and removes the folder', async () => {
    const dir = await SliceDir.create();
    const file = await dir.write('api', { A: 'plain', B: 'two words', C: 'q"uote' });
    expect((await stat(dir.dir)).mode & 0o777).toBe(PRIVATE_DIR_MODE);
    expect((await stat(file)).mode & 0o777).toBe(PRIVATE_FILE_MODE);
    expect(await readFile(file, 'utf8')).toBe('A=plain\nB="two words"\nC="q\\"uote"\n');
    await dir.remove();
    await expect(stat(dir.dir)).rejects.toThrow();
  });
});
