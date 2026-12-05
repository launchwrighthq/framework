// Projects whose pinned `@launchwrighthq/cli` is a workspace link or a published install. Each
// entry writes what it is (`source` or `dist`) and its arguments into the marker file.
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

/** The tsx package that the CLI package resolves. A workspace copy links it, as pnpm does. */
const TSX_DIR = dirname(createRequire(import.meta.url).resolve('tsx/package.json'));

export interface PinnedCli {
  /** The project root. */
  project: string;
  /** The package folder that the project link points at. */
  pkg: string;
  /** The file that the entry writes. */
  marker: string;
}

/** A CLI package in `pkg` with `src/bin.mts` (TypeScript syntax, so only tsx runs it) and `dist/main.mjs`. */
async function cliPackage(pkg: string, marker: string): Promise<void> {
  await mkdir(join(pkg, 'src'), { recursive: true });
  await mkdir(join(pkg, 'dist'), { recursive: true });
  await writeFile(join(pkg, 'package.json'), '{"name":"@launchwrighthq/cli","version":"0.1.0","type":"module"}\n');
  const write = `writeFileSync(${JSON.stringify(marker)}, [kind, ...process.argv.slice(2)].join(' '));\n`;
  await writeFile(join(pkg, 'src', 'bin.mts'), `import { writeFileSync } from 'node:fs';\nconst kind: string = 'source';\n${write}`);
  await writeFile(join(pkg, 'dist', 'main.mjs'), `import { writeFileSync } from 'node:fs';\nconst kind = 'dist';\n${write}`);
}

/** A project in `<dir>/project` whose `node_modules/@launchwrighthq/cli` links to `target`. */
async function projectLinkedTo(dir: string, target: string): Promise<string> {
  const project = join(dir, 'project');
  await mkdir(join(project, 'node_modules', '@launchwrighthq'), { recursive: true });
  await writeFile(join(project, 'package.json'), '{"name":"p","private":true}\n');
  await writeFile(join(project, 'launchwright.config.ts'), 'export default {};\n');
  await symlink(target, join(project, 'node_modules', '@launchwrighthq', 'cli'), 'dir');
  return project;
}

/** A framework checkout: the pinned CLI links to `<dir>/workspace/cli`, which holds `src/bin.mts` and its own tsx. */
export async function workspaceCli(dir: string): Promise<PinnedCli> {
  const pkg = join(dir, 'workspace', 'cli');
  const marker = join(dir, 'ran');
  await cliPackage(pkg, marker);
  await mkdir(join(pkg, 'node_modules'), { recursive: true });
  await symlink(TSX_DIR, join(pkg, 'node_modules', 'tsx'), 'dir');
  return { project: await projectLinkedTo(dir, pkg), pkg, marker };
}

/** A pnpm install of a published CLI: the link points into `node_modules/.pnpm`, and the package also holds `src/bin.mts`. */
export async function publishedCli(dir: string): Promise<PinnedCli> {
  const pkg = join(dir, 'store', 'node_modules', '.pnpm', 'cli@0.1.0', 'node_modules', '@launchwrighthq', 'cli');
  const marker = join(dir, 'ran');
  await cliPackage(pkg, marker);
  return { project: await projectLinkedTo(dir, pkg), pkg, marker };
}
