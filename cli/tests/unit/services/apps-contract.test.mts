import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { APPS_CONTRACT_FILE, appsContractText, resolveApps } from '@launchwrighthq/kernel';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { envMarker } from '../../../src/env-probe.mts';
import { appsContractDrift, contractSections, markerPaths, writeAppsContract } from '../../../src/services/apps-contract.mts';

const APPS = resolveApps({ modules: { queue: {} }, apps: { worker: { runtime: 'python', modules: ['queue'] } } });

describe('writeAppsContract', () => {
  it('writes the contract text under the project root', async () => {
    const root = await tmpDir();
    expect(await writeAppsContract(root, APPS)).toBe(join(root, APPS_CONTRACT_FILE));
    expect(await readFile(join(root, APPS_CONTRACT_FILE), 'utf8')).toBe(appsContractText(APPS));
  });
});

describe('appsContractDrift', () => {
  it('finds no drift in a file that the writer wrote', async () => {
    const root = await tmpDir();
    await writeAppsContract(root, APPS);
    expect(await appsContractDrift(root, APPS)).toBeUndefined();
  });

  it('names a missing file and a file that differs', async () => {
    const root = await tmpDir();
    expect(await appsContractDrift(root, APPS)).toBe('contracts/apps.json is missing');
    await mkdir(join(root, 'contracts'), { recursive: true });
    await writeFile(join(root, APPS_CONTRACT_FILE), '{ not json');
    expect(await appsContractDrift(root, APPS)).toBe('contracts/apps.json is not valid JSON');
  });
});

describe('appsContractDrift with sections', () => {
  const SECTIONS = { queue: { url: { $env: 'QUEUE_URL' } } };

  it('keeps the sections of the file when the caller passes none, as lw check does', async () => {
    const root = await tmpDir();
    await writeAppsContract(root, APPS, SECTIONS);
    expect(await appsContractDrift(root, APPS)).toBeUndefined();
    expect(await appsContractDrift(root, APPS, SECTIONS)).toBeUndefined();
  });

  it('names the sections when they differ or when the caller expects none', async () => {
    const root = await tmpDir();
    await writeAppsContract(root, APPS, SECTIONS);
    expect(await appsContractDrift(root, APPS, { queue: { url: { $env: 'OTHER_URL' } } })).toBe('contracts/apps.json differs at sections.queue.url.$env');
    expect(await appsContractDrift(root, APPS, null)).toBe('contracts/apps.json differs at sections');
  });
});

describe('appsContractDrift with environments', () => {
  const SECTIONS = { queue: { retries: 3 } };
  const ENVIRONMENTS = { production: { queue: { url: { $env: 'QUEUE_URL' } } } };

  it('keeps the overlays of the file when the caller passes no sections, as lw check does', async () => {
    const root = await tmpDir();
    await writeAppsContract(root, APPS, SECTIONS, ENVIRONMENTS);
    expect(await appsContractDrift(root, APPS)).toBeUndefined();
    expect(await appsContractDrift(root, APPS, SECTIONS, ENVIRONMENTS)).toBeUndefined();
  });

  it('names the overlays when the caller expects none', async () => {
    const root = await tmpDir();
    await writeAppsContract(root, APPS, SECTIONS, ENVIRONMENTS);
    expect(await appsContractDrift(root, APPS, SECTIONS)).toBe('contracts/apps.json differs at environments');
  });
});

describe('contractSections', () => {
  const APPS_TWO = resolveApps({
    modules: { queue: {}, http: {} },
    apps: { worker: { runtime: 'python', modules: ['queue'] }, api: { runtime: 'node', modules: ['http'] } },
  });

  it('gives no sections to a project without a Python app', () => {
    const node = resolveApps({ modules: { http: {} }, apps: { api: { runtime: 'node', modules: ['http'] } } });
    expect(contractSections({ config: { modules: { http: { timeoutMs: 1 } } }, keys: [], undeclared: [], readByProject: [] }, node)).toEqual({ dropped: [] });
  });

  it('keeps kernel, env and the modules of Python apps with each whole env key as $env', () => {
    const config = {
      modules: { queue: { url: envMarker(0), retries: 3, hosts: ['a', envMarker(1)] }, http: { timeoutMs: 1 } },
      queue: { retries: 4 },
      env: { selector: 'APP_ENV' },
      kernel: { deployedEnvs: ['production'] },
    };
    expect(contractSections({ config, keys: ['QUEUE_URL', 'QUEUE_HOST'], undeclared: [], readByProject: [] }, APPS_TWO)).toEqual({
      sections: {
        queue: { url: { $env: 'QUEUE_URL' }, retries: 4, hosts: ['a', { $env: 'QUEUE_HOST' }] },
        env: { selector: 'APP_ENV' },
        kernel: { deployedEnvs: ['production'] },
      },
      dropped: [],
    });
  });

  it('leaves out a key inside text, a key name from env, a function and a value JSON cannot hold', () => {
    const config = { modules: { queue: { dsn: `amqp://${envMarker(0)}@q`, [envMarker(0)]: 1, hook: () => 1, port: Number.NaN, name: 'q' } } };
    expect(contractSections({ config, keys: ['QUEUE_PASSWORD'], undeclared: [], readByProject: [] }, APPS_TWO)).toEqual({
      sections: { queue: { name: 'q' } },
      dropped: [
        'queue.dsn builds its value from env key QUEUE_PASSWORD, so Python does not get it. Read the key whole.',
        'queue has a key from env key QUEUE_PASSWORD, so Python does not get it.',
        'queue.port is not a JSON value, so Python does not get it.',
      ],
    });
  });
});

describe('contractSections with environments', () => {
  const APPS_TWO = resolveApps({
    modules: { queue: {}, http: {} },
    apps: { worker: { runtime: 'python', modules: ['queue'] }, api: { runtime: 'node', modules: ['http'] } },
  });

  it('keeps the Python sections of each overlay with each whole env key as $env', () => {
    const config = { modules: { queue: {} }, environments: { production: { queue: { url: envMarker(0), dsn: `x${envMarker(0)}` }, http: { timeoutMs: 5 } } } };
    expect(contractSections({ config, keys: ['QUEUE_URL'], undeclared: [], readByProject: [] }, APPS_TWO)).toEqual({
      sections: { queue: {} },
      environments: { production: { queue: { url: { $env: 'QUEUE_URL' } } } },
      dropped: ['environments.production.queue.dsn builds its value from env key QUEUE_URL, so Python does not get it. Read the key whole.'],
    });
  });

  it('gives no overlays to a config without the environments key', () => {
    expect(contractSections({ config: { modules: { queue: {} } }, keys: [], undeclared: [], readByProject: [] }, APPS_TWO)).not.toHaveProperty('environments');
  });
});

describe('markerPaths', () => {
  const APPS_TWO = resolveApps({
    modules: { queue: {}, http: {} },
    apps: { worker: { runtime: 'python', modules: ['queue'] }, api: { runtime: 'node', modules: ['http'] } },
  });

  it('names each Python section path where a marker of a listed key lands', () => {
    const config = {
      modules: {
        queue: { token: envMarker(1), dsn: `${envMarker(0)}:${envMarker(1)}:${envMarker(1)}`, hosts: ['a', envMarker(0)], [envMarker(1)]: 1 },
        http: { key: envMarker(1) },
      },
    };
    const probe = { config, keys: ['QUEUE_URL', 'UNDECLARED_TOKEN'], undeclared: ['UNDECLARED_TOKEN'], readByProject: ['UNDECLARED_TOKEN'] };
    expect(markerPaths(probe, APPS_TWO, ['UNDECLARED_TOKEN'])).toEqual(new Map([['UNDECLARED_TOKEN', ['queue.token', 'queue.dsn', 'queue']]]));
  });

  it('names the overlay path where a marker of a listed key lands', () => {
    const config = { modules: { queue: {} }, environments: { production: { queue: { token: envMarker(0) }, http: { key: envMarker(0) } } } };
    const probe = { config, keys: ['UNDECLARED_TOKEN'], undeclared: ['UNDECLARED_TOKEN'], readByProject: ['UNDECLARED_TOKEN'] };
    expect(markerPaths(probe, APPS_TWO, ['UNDECLARED_TOKEN'])).toEqual(new Map([['UNDECLARED_TOKEN', ['environments.production.queue.token']]]));
  });
});
