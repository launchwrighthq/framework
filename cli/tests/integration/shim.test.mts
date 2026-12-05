import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { delegateToProject } from '../../src/shim.mts';
import { temp } from '../support/cli.mts';
import { publishedCli, workspaceCli } from '../support/pinned-cli.mts';

describe('delegateToProject', () => {
  async function projectWithMarkerCli(): Promise<{ dir: string; marker: string }> {
    const dir = await temp();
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

  it('runs the pinned copy for a project command', async () => {
    const { dir, marker } = await projectWithMarkerCli();
    const self = join(dir, 'self.mjs');
    await writeFile(self, '\n');
    expect(delegateToProject(['dev'], dir, self)).toBe(0);
    await expect(realpath(marker)).resolves.toBe(marker);
  });

  it('runs src/bin.mts with tsx when the pinned copy links into a workspace', async () => {
    const dir = await temp();
    const cli = await workspaceCli(dir);
    const self = join(dir, 'self.mjs');
    await writeFile(self, '\n');
    expect(delegateToProject(['dev', '--dry-run'], cli.project, self)).toBe(0);
    expect(await readFile(cli.marker, 'utf8')).toBe('source dev --dry-run');
  });

  it('runs dist/main.mjs of a published copy that also holds src/bin.mts', async () => {
    const dir = await temp();
    const cli = await publishedCli(dir);
    const self = join(dir, 'self.mjs');
    await writeFile(self, '\n');
    expect(delegateToProject(['dev', '--dry-run'], cli.project, self)).toBe(0);
    expect(await readFile(cli.marker, 'utf8')).toBe('dist dev --dry-run');
  });

  it('handles the command itself when it is the source copy of the link', async () => {
    const dir = await temp();
    const cli = await workspaceCli(dir);
    expect(delegateToProject(['dev'], cli.project, join(cli.pkg, 'src', 'bin.mts'))).toBeNull();
    await expect(realpath(cli.marker)).rejects.toThrow();
  });
});
