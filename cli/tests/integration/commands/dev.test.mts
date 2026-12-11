import { cp } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { HostFacts } from '@launchwrighthq/dev';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { main } from '../../../src/main.mts';
import { capture, temp } from '../../support/cli.mts';

const devFixture = fileURLToPath(new URL('../../../fixtures/dev-project', import.meta.url));
/** A Linux machine outside WSL: a test never reads the host. */
const LINUX: HostFacts = { platform: 'linux', osRelease: '6.8.0', procVersion: '', mounts: '' };

afterEach(() => {
  vi.restoreAllMocks();
});

describe('lw dev commands', () => {
  it('prints the plan of lw dev --dry-run in a project', async () => {
    const dir = await temp('lw-cli-dev-');
    const root = join(dir, 'project');
    await cp(devFixture, root, { recursive: true });
    const io = capture();
    expect(await main(['dev', '--dry-run', '--no-services', 'api'], { cwd: root, configDir: join(dir, 'config'), host: LINUX })).toBe(0);
    expect(io.out.join('')).toBe(
      [`project fixture (${root}), env local, env file ${join(root, 'fixture.env')}`, 'services none', 'surface api (dev.surfaces.api, port 47100, tunnel never, env slice api): node surfaces/server.mjs', 'fleet off', ''].join('\n'),
    );
  });

  it('reports a dev error as one line with its code and exit 1', async () => {
    const dir = await temp('lw-cli-dev-');
    const root = join(dir, 'project');
    await cp(devFixture, root, { recursive: true });
    const io = capture();
    expect(await main(['dev', 'nope'], { cwd: root, configDir: join(dir, 'config'), host: LINUX })).toBe(1);
    expect(io.err.join('')).toBe('lw dev: dev.surface.unknown: Unknown surface nope. Surfaces: api, web, admin.\n');
  });

  it('lists the subcommands of lw dev in lw dev --help', async () => {
    const dir = await temp('lw-cli-dev-');
    const root = join(dir, 'project');
    await cp(devFixture, root, { recursive: true });
    const io = capture();
    expect(await main(['dev', '--help'], { cwd: root, configDir: join(dir, 'config'), host: LINUX })).toBe(0);
    const commands = io.out.join('').split('Commands:')[1]?.split('\n').map((l) => /^ {2}([a-z]+)/.exec(l)?.[1]).filter((w) => w !== undefined);
    expect(commands).toEqual(['ps', 'stop', 'status', 'reload', 'restart', 'logs', 'services', 'tunnel', 'tailnet']);
  });

  it('runs lw dev stop and the old lw stop, each with the -e option after its name', async () => {
    const dir = await temp('lw-cli-dev-');
    const root = join(dir, 'project');
    await cp(devFixture, root, { recursive: true });
    const io = capture();
    expect(await main(['dev', 'stop', '-e', 'staging'], { cwd: root, configDir: join(dir, 'config'), host: LINUX })).toBe(0);
    expect(await main(['stop', '-e', 'staging'], { cwd: root, configDir: join(dir, 'config'), host: LINUX })).toBe(0);
    expect(io.err.join('')).toBe('lw dev stop: no lw dev run in this checkout\nlw stop: no lw dev run in this checkout\n');
  });
});
