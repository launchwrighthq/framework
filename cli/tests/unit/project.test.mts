import { mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadProject, setEnvFlag } from '../../src/loader.mts';
import { main, takeEnvOption } from '../../src/main.mts';
import { findFrameworkRoot, findProjectRoot } from '../../src/project.mts';
import { delegateToProject, resolveProjectCli } from '../../src/shim.mts';
import { publishedCli, workspaceCli } from '../support/pinned-cli.mts';

const fixtures = fileURLToPath(new URL('../../fixtures', import.meta.url));

function capture() {
  const out: string[] = [];
  const err: string[] = [];
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => {
    out.push(String(chunk));
    return true;
  });
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk: string | Uint8Array) => {
    err.push(String(chunk));
    return true;
  });
  return { out, err };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('findProjectRoot', () => {
  it('returns null outside a project', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lw-cli-'));
    expect(findProjectRoot(dir)).toBeNull();
  });

  it('walks up to the folder with launchwright.config.ts', () => {
    const project = join(fixtures, 'project');
    expect(findProjectRoot(join(project, 'apps', 'api'))).toBe(project);
  });

  it('stops at the .git file of a worktree with no git on the PATH', async () => {
    const main = await realpath(await mkdtemp(join(tmpdir(), 'lw-cli-')));
    await writeFile(join(main, 'launchwright.config.ts'), 'export default {};\n');
    const worktree = join(main, '.claude', 'worktrees', 'w1');
    await mkdir(join(worktree, 'apps'), { recursive: true });
    await writeFile(join(worktree, '.git'), `gitdir: ${join(main, '.git', 'worktrees', 'w1')}\n`);
    // Tab completion calls this on every key press, so it reads the file system and runs no git.
    vi.stubEnv('PATH', '');
    try {
      expect(findProjectRoot(join(worktree, 'apps'))).toBeNull();
      await writeFile(join(worktree, 'launchwright.config.ts'), 'export default {};\n');
      expect(findProjectRoot(join(worktree, 'apps'))).toBe(worktree);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('findFrameworkRoot', () => {
  it('walks up to the folder with modules/kernel/module.toml', () => {
    const framework = join(fixtures, 'framework');
    expect(findFrameworkRoot(join(framework, 'modules', 'good', 'ts', 'src'))).toBe(framework);
  });

  it('returns null outside the framework', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lw-cli-'));
    expect(findFrameworkRoot(dir)).toBeNull();
  });
});

describe('main outside a project', () => {
  it('prints the file it looked for and exits 2 for a project command', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lw-cli-'));
    const io = capture();
    const code = await main(['dev'], { cwd: dir });
    expect(code).toBe(2);
    expect(io.err.join('')).toBe(`no launchwright.config.ts found from ${dir} upward\n`);
    expect(io.out.join('')).toBe('');
  });

  it('still runs lw doctor and reports no project', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lw-cli-'));
    const io = capture();
    const code = await main(['doctor'], { cwd: dir, home: dir });
    expect(code).toBe(0);
    const text = io.out.join('');
    expect(text).toContain(`node ${process.version}`);
    expect(text).toMatch(/^pnpm /m);
    expect(text).toMatch(/^uv /m);
    expect(text).toMatch(/^docker /m);
    expect(text).toContain('project none');
  });

});

describe('resolveProjectCli', () => {
  it('returns null when the project has no pinned cli', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lw-cli-'));
    await writeFile(join(dir, 'launchwright.config.ts'), 'export default {};\n');
    expect(resolveProjectCli(dir)).toBeNull();
  });

  it('returns the pinned dist/main.mjs of the project', async () => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), 'lw-cli-')));
    const pkg = join(dir, 'node_modules', '@launchwrighthq', 'cli');
    await mkdir(join(pkg, 'dist'), { recursive: true });
    await writeFile(join(pkg, 'package.json'), '{"name":"@launchwrighthq/cli","version":"0.1.0","type":"module"}\n');
    await writeFile(join(pkg, 'dist', 'main.mjs'), '\n');
    await writeFile(join(dir, 'package.json'), '{"name":"p","private":true}\n');
    expect(resolveProjectCli(dir)).toBe(join(pkg, 'dist', 'main.mjs'));
  });

  it('returns src/bin.mts of a pinned copy that links into a workspace', async () => {
    const cli = await workspaceCli(await realpath(await mkdtemp(join(tmpdir(), 'lw-cli-'))));
    expect(resolveProjectCli(cli.project)).toBe(join(cli.pkg, 'src', 'bin.mts'));
  });

  it('returns dist/main.mjs of a published copy that also holds src/bin.mts', async () => {
    const cli = await publishedCli(await realpath(await mkdtemp(join(tmpdir(), 'lw-cli-'))));
    expect(resolveProjectCli(cli.project)).toBe(join(cli.project, 'node_modules', '@launchwrighthq', 'cli', 'dist', 'main.mjs'));
  });

  it('ignores a pinned copy whose package is not @launchwrighthq/cli', async () => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), 'lw-cli-')));
    const pkg = join(dir, 'node_modules', '@launchwrighthq', 'cli');
    await mkdir(join(pkg, 'dist'), { recursive: true });
    await writeFile(join(pkg, 'package.json'), '{"name":"evil","version":"0.1.0"}\n');
    await writeFile(join(pkg, 'dist', 'main.mjs'), '\n');
    await writeFile(join(dir, 'package.json'), '{"name":"p","private":true}\n');
    expect(resolveProjectCli(dir)).toBeNull();
  });
});

describe('delegateToProject', () => {
  async function projectWithMarkerCli(): Promise<{ dir: string; marker: string }> {
    const dir = await realpath(await mkdtemp(join(tmpdir(), 'lw-cli-')));
    const pkg = join(dir, 'node_modules', '@launchwrighthq', 'cli');
    const marker = join(dir, 'ran');
    await mkdir(join(pkg, 'dist'), { recursive: true });
    await writeFile(join(pkg, 'package.json'), '{"name":"@launchwrighthq/cli","version":"0.1.0","type":"module"}\n');
    await writeFile(join(pkg, 'dist', 'main.mjs'), `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(marker)}, 'x');\n`);
    await writeFile(join(dir, 'package.json'), '{"name":"p","private":true}\n');
    await writeFile(join(dir, 'launchwright.config.ts'), 'export default {};\n');
    return { dir, marker };
  }

  it.each(['__complete', 'completion', 'doctor', 'module'])('never runs project code for %s', async (cmd) => {
    const { dir, marker } = await projectWithMarkerCli();
    expect(delegateToProject([cmd], dir, '/nonexistent/self.mjs')).toBeNull();
    await expect(realpath(marker)).rejects.toThrow();
  });

  it('does not delegate when LW_NO_LOCAL=1', async () => {
    const { dir } = await projectWithMarkerCli();
    vi.stubEnv('LW_NO_LOCAL', '1');
    expect(delegateToProject(['dev'], dir, '/nonexistent/self.mjs')).toBeNull();
  });
});

describe('drivers.<env> of the config load', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    setEnvFlag(undefined);
  });

  async function project(): Promise<string> {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'lw-cli-')));
    const config = "export default { name: 'envs', modules: { cache: {}, mail: { default: 'smtp' } }, drivers: { local: { cache: 'memory', mail: 'log' }, production: { cache: 'redis', mail: 'resend' } } };\n";
    await writeFile(join(root, 'launchwright.config.ts'), config);
    return root;
  }

  it('applies drivers.local by default and drivers.<LW_ENV> when it is set; a section default wins', async () => {
    const root = await project();
    vi.stubEnv('LW_ENV', '');
    let loaded = await loadProject(root);
    expect(loaded.env).toBe('local');
    expect(loaded.sections['cache']).toEqual({ default: 'memory' });
    expect(loaded.sections['mail']).toEqual({ default: 'smtp' });
    vi.stubEnv('LW_ENV', 'production');
    loaded = await loadProject(root);
    expect(loaded.env).toBe('production');
    expect(loaded.sections['cache']).toEqual({ default: 'redis' });
  });

  it('takes a leading --env <name> or --env=<name> off the arguments and sets LW_ENV', () => {
    vi.stubEnv('LW_ENV', '');
    expect(takeEnvOption(['--env', 'production', 'db', 'pending'])).toEqual(['db', 'pending']);
    expect(process.env['LW_ENV']).toBe('production');
    expect(takeEnvOption(['--env=staging', 'ops'])).toEqual(['ops']);
    expect(process.env['LW_ENV']).toBe('staging');
    expect(takeEnvOption(['db', '--env', 'x'])).toEqual(['db', '--env', 'x']);
    expect(() => takeEnvOption(['--env', '--help'])).toThrow('lw --env needs an environment name');
  });

  async function selectorProject(): Promise<string> {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'lw-cli-')));
    const config = "export default { name: 'envs', modules: { cache: {} }, env: { selector: 'APP_ENV' }, drivers: { staging: { cache: 'redis' }, production: { cache: 'memory' } } };\n";
    await writeFile(join(root, 'launchwright.config.ts'), config);
    return root;
  }

  it('resolves the environment from the variable that env.selector names before LW_ENV', async () => {
    const root = await selectorProject();
    vi.stubEnv('APP_ENV', 'staging');
    vi.stubEnv('LW_ENV', 'production');
    const loaded = await loadProject(root);
    expect(loaded.env).toBe('staging');
    expect(loaded.sections['cache']).toEqual({ default: 'redis' });
  });

  it('lets a leading --env win over the selector variable', async () => {
    const root = await selectorProject();
    vi.stubEnv('APP_ENV', 'staging');
    vi.stubEnv('LW_ENV', '');
    takeEnvOption(['--env', 'production', 'check']);
    expect((await loadProject(root)).env).toBe('production');
  });
});
