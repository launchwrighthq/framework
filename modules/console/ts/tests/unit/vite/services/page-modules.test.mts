// The modules that a console build has pages for: the reading of the project config, and the pages
// that a build drops.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { disabledPages, enabledModules, projectModules } from '../../../../src/vite/services/page-modules.mts';

async function project(config: string | null): Promise<string> {
  const root = await tmpDir();
  await mkdir(join(root, 'apps', 'console'), { recursive: true });
  if (config !== null) await writeFile(join(root, 'launchwright.config.ts'), config);
  return join(root, 'apps', 'console');
}

describe('enabledModules', () => {
  it('takes the module sections, the sections of each environment and console.modules', () => {
    const config = { name: 'app', modules: { auth: {}, console: { modules: ['webhooks'] } }, environments: { production: { mail: {} } } };
    expect([...enabledModules(config)]).toEqual(expect.arrayContaining(['console', 'auth', 'mail', 'webhooks']));
    expect(enabledModules(config).has('queue')).toBe(false);
  });
});

describe('projectModules', () => {
  it('reads the config of the project above the app folder', async () => {
    const app = await project("const auth: object = {};\nexport default { name: 'app', modules: { auth } };\n");
    const modules = await projectModules(app);
    expect([modules?.has('auth'), modules?.has('webhooks')]).toEqual([true, false]);
  });

  it('gives null with no config above the app folder', async () => {
    expect(await projectModules(await project(null))).toBeNull();
  });

  it('refuses a config that does not load and names its file', async () => {
    const app = await project("throw new Error('no database url');\n");
    await expect(projectModules(app)).rejects.toMatchObject({ code: 'console.pages.config', message: expect.stringMatching(/launchwright\.config\.ts.*no database url/) });
  });
});

describe('disabledPages', () => {
  const code = "const P = [modulePage('auth', a, () => import('./a.page.tsx')), modulePage('webhooks', b, () => import('./b.page.tsx'))];";

  it('puts null in place of the import of a module that is not enabled', () => {
    expect(disabledPages(code, '/x/pages.mts', new Set(['auth']))).toBe("const P = [modulePage('auth', a, () => import('./a.page.tsx')), modulePage('webhooks', b, null)];");
  });

  it('changes nothing when every module is enabled', () => {
    expect(disabledPages(code, '/x/pages.mts', new Set(['auth', 'webhooks']))).toBeNull();
  });
});
