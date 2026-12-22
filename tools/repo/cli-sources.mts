// The sources of the built CLI, for the read trace of a test that starts it. devbox selects the
// tests of a runner step by the files they read. Git ignores cli/dist, so a trace that names only the
// bundle would leave these tests out after a change of a CLI source.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

/** The esbuild metafile that the `build` script of `cli/package.json` writes. Its paths start at `cli/`. */
const METAFILE = join('node_modules', '.cache', 'lw-cli-meta.json');

/** The folders that `cli/scripts/catalogue.mjs` copies whole. */
const COPIED = ['skeleton', 'codemods', 'templates'];

/** The build itself: its command in `package.json` and the script that writes the catalogue. */
const BUILD = ['package.json', 'scripts'];

/** The parts of a module that the catalogue holds. It lists the driver folder and copies the others. */
const OF_MODULE = ['module.toml', 'env.toml', 'stubs', join('contracts', 'jobs', 'kinds'), join('ts', 'src', 'drivers')];

/** Reads the metadata of `path`, and of each file below a folder. A missing path counts too. */
function touch(path: string): void {
  if (!existsSync(path) || !statSync(path).isDirectory()) return;
  for (const entry of readdirSync(path)) if (entry !== 'node_modules') touch(join(path, entry));
}

/** Touches every source file that the build of the CLI at `repo` read. It opens none of them. */
export function touchCliSources(repo: string): void {
  const cli = join(repo, 'cli');
  const file = join(cli, METAFILE);
  if (!existsSync(file)) throw new Error(`${file} is missing. Run tools/repo/cli-dist.sh, which builds the CLI.`);
  const { inputs } = JSON.parse(readFileSync(file, 'utf8')) as { inputs: Record<string, unknown> };
  for (const input of Object.keys(inputs)) touch(resolve(cli, input));
  for (const name of BUILD) touch(join(cli, name));
  for (const name of COPIED) touch(join(repo, name));
  for (const module of readdirSync(join(repo, 'modules'))) for (const part of OF_MODULE) touch(join(repo, 'modules', module, part));
}
