// Writes dist/catalogue/: the data that a published `lw` needs for `lw new`, `lw add` and
// `lw upgrade` outside the framework repo. Per module: module.toml, env.toml, stubs/, the job kind
// contracts of contracts/jobs/kinds/ and drivers.json (driver names per kind). Also skeleton/,
// codemods/ and templates/ (the app templates of lw add app --template).
import { cp, mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = dirname(dirname(fileURLToPath(import.meta.url)));
const repo = dirname(cli);
const out = join(cli, 'dist', 'catalogue');

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

async function drivers(dir) {
  const root = join(dir, 'ts', 'src', 'drivers');
  if (!(await exists(root))) return {};
  const result = {};
  for (const kind of (await readdir(root, { withFileTypes: true })).filter((e) => e.isDirectory())) {
    result[kind.name] = (await readdir(join(root, kind.name)))
      .filter((f) => f.endsWith('.mts'))
      .map((f) => f.slice(0, -4))
      .filter((n) => n !== 'contract' && n !== 'fake')
      .sort();
  }
  return result;
}

await rm(out, { recursive: true, force: true });
for (const entry of await readdir(join(repo, 'modules'), { withFileTypes: true })) {
  const dir = join(repo, 'modules', entry.name);
  if (!entry.isDirectory() || !(await exists(join(dir, 'module.toml')))) continue;
  const target = join(out, 'modules', entry.name);
  await mkdir(target, { recursive: true });
  await cp(join(dir, 'module.toml'), join(target, 'module.toml'));
  if (await exists(join(dir, 'env.toml'))) await cp(join(dir, 'env.toml'), join(target, 'env.toml'));
  if (await exists(join(dir, 'stubs'))) await cp(join(dir, 'stubs'), join(target, 'stubs'), { recursive: true });
  const kinds = join('contracts', 'jobs', 'kinds');
  if (await exists(join(dir, kinds))) await cp(join(dir, kinds), join(target, kinds), { recursive: true });
  await writeFile(join(target, 'drivers.json'), `${JSON.stringify(await drivers(dir), null, 2)}\n`);
}
for (const name of ['skeleton', 'codemods', 'templates']) {
  if (await exists(join(repo, name))) await cp(join(repo, name), join(out, name), { recursive: true });
}
// `lw dev tailnet local on` copies this program to the machine. The bundle holds its functions only.
await cp(join(repo, 'modules', 'tunnel', 'ts', 'src', 'services', 'local-access-program.mjs'), join(cli, 'dist', 'local-access-program.mjs'));
process.stdout.write(`wrote ${out}\n`);
