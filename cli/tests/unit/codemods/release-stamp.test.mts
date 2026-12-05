import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { main } from '../../../src/main.mts';
import { capture, temp } from '../../support/cli.mts';

afterEach(() => {
  vi.restoreAllMocks();
});

const CONFIG = `import { defineConfig } from '@launchwrighthq/kernel';

export default defineConfig({
  name: 'shop',
  modules: {
    client: { release: 'shop-dev' },
    console: {
      title: 'Shop',
      release: process.env.RELEASE ?? 'dev', // set by CI
      roles: ['admin'],
    },
    observe: {
      errors: { default: 'sentry', drivers: { sentry: { dsn: 'https://k@sentry.example/1', release: \`v\${1}\` } } },
    },
    http: { cors: { origins: ['https://release.example'] } },
  },
});
`;

const WANT = `import { defineConfig } from '@launchwrighthq/kernel';

export default defineConfig({
  name: 'shop',
  modules: {
    client: {},
    console: {
      title: 'Shop',
      roles: ['admin'],
    },
    observe: {
      errors: { default: 'sentry', drivers: { sentry: { dsn: 'https://k@sentry.example/1' } } },
    },
    http: { cors: { origins: ['https://release.example'] } },
  },
});
`;

const APP = `export function Shell() {
  return <ConsoleApp pages={pages} release={import.meta.env.VITE_RELEASE ?? ''} title="Shop" />;
}
`;

async function project(files: Record<string, string>): Promise<string> {
  const root = await temp();
  for (const [file, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, file)), { recursive: true });
    await writeFile(join(root, file), text);
  }
  return root;
}

type Codemod = (ctx: { root: string; from: string; to: string; out: (line: string) => void }) => Promise<void>;
const CODEMOD = fileURLToPath(new URL('../../../../codemods/0.2.0/010-release-stamp.mjs', import.meta.url));

async function run(root: string): Promise<string[]> {
  const releaseStamp = ((await import(pathToFileURL(CODEMOD).href)) as { default: Codemod }).default;
  const lines: string[] = [];
  await releaseStamp({ root, from: '0.1.0', to: '0.2.0', out: (line: string) => lines.push(line) });
  return lines;
}

describe('codemod 0.2.0 release stamp', () => {
  it('removes every hand-set release and writes VERSION and CHANGELOG.md', async () => {
    const root = await project({
      'launchwright.config.ts': CONFIG,
      'apps/console/src/shell.tsx': APP,
      'package.json': '{ "name": "shop", "version": "1.3.0" }\n',
    });
    expect(await run(root)).toEqual([
      '0.2.0 release stamp: removed client.release from launchwright.config.ts',
      '0.2.0 release stamp: removed console.release from launchwright.config.ts',
      '0.2.0 release stamp: removed sentry.release from launchwright.config.ts',
      '0.2.0 release stamp: removed the release prop of ConsoleApp in apps/console/src/shell.tsx',
      '0.2.0 release stamp: wrote VERSION 1.3.0 from package.json',
      '0.2.0 release stamp: wrote CHANGELOG.md with a title and no section',
    ]);
    expect(await readFile(join(root, 'launchwright.config.ts'), 'utf8')).toBe(WANT);
    expect(await readFile(join(root, 'apps/console/src/shell.tsx'), 'utf8')).toBe(APP.replace(" release={import.meta.env.VITE_RELEASE ?? ''}", ''));
    expect(await readFile(join(root, 'VERSION'), 'utf8')).toBe('1.3.0\n');
    expect(await readFile(join(root, 'CHANGELOG.md'), 'utf8')).toMatch(/^# Changelog\n/);
  });

  it('changes nothing on a second run', async () => {
    const root = await project({ 'launchwright.config.ts': CONFIG, 'apps/console/src/shell.tsx': APP, 'package.json': '{ "name": "shop" }\n' });
    await run(root);
    const config = await readFile(join(root, 'launchwright.config.ts'), 'utf8');
    expect(await run(root)).toEqual([]);
    expect(await readFile(join(root, 'launchwright.config.ts'), 'utf8')).toBe(config);
  });

  it('writes VERSION 0.1.0 when the root package.json has no semver version', async () => {
    const root = await project({ 'package.json': '{ "name": "shop", "version": "1.0" }\n' });
    expect(await run(root)).toContain('0.2.0 release stamp: wrote VERSION 0.1.0 from the default');
    expect(await readFile(join(root, 'VERSION'), 'utf8')).toBe('0.1.0\n');
  });

  it('keeps an existing VERSION and CHANGELOG.md', async () => {
    const root = await project({ VERSION: '2.0.0\n', 'CHANGELOG.md': '# Log\n', 'package.json': '{ "version": "1.0.0" }\n' });
    expect(await run(root)).toEqual([]);
    expect(await readFile(join(root, 'VERSION'), 'utf8')).toBe('2.0.0\n');
    expect(await readFile(join(root, 'CHANGELOG.md'), 'utf8')).toBe('# Log\n');
  });

  it('runs from lw upgrade to 0.2.0', async () => {
    const root = await project({
      'launchwright.config.ts': CONFIG,
      'package.json': `${JSON.stringify({ name: 'shop', version: '1.3.0', dependencies: { '@launchwrighthq/kernel': '^0.1.0' } }, null, 2)}\n`,
    });
    const io = capture();
    expect(await main(['upgrade', '--to', '0.2.0', '--no-install', '--no-backfill'], { cwd: root })).toBe(0);
    expect(io.out.join('')).toContain('codemod  0.2.0/010-release-stamp.mjs');
    // `lw upgrade` also writes section apps with the default apps whose folder exists: none here.
    expect(io.out.join('')).toContain('wrote    apps (none) to launchwright.config.ts');
    expect(await readFile(join(root, 'launchwright.config.ts'), 'utf8')).toBe(WANT.replace('  },\n});\n', '  },\n  apps: {},\n});\n'));
    expect(await readFile(join(root, 'VERSION'), 'utf8')).toBe('1.3.0\n');
  });
});
