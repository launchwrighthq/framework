import { access, copyFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** The fixture modules: `<name>/manifest.toml` and `<name>/env.toml`. */
export const MODULES = join(import.meta.dirname, '..', '..', '..', 'fixtures', 'modules');

async function present(file: string): Promise<string | null> {
  try {
    await access(file);
    return file;
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw cause;
  }
}

/** The manifest of a fixture module, or null for a module without a fixture. */
export function fixtureManifest(module: string): Promise<string | null> {
  return present(join(MODULES, module, 'manifest.toml'));
}

/** The env.toml of a fixture module, or null. */
export function fixtureEnv(module: string): Promise<string | null> {
  return present(join(MODULES, module, 'env.toml'));
}

/** Installs fixture modules as release packages in `<root>/node_modules/@launchwrighthq/<name>`. */
export async function installModules(root: string, names: string[]): Promise<void> {
  for (const name of names) {
    const dir = join(root, 'node_modules', '@launchwrighthq', name);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'package.json'), `${JSON.stringify({ name: `@launchwrighthq/${name}` })}\n`);
    await copyFile(join(MODULES, name, 'manifest.toml'), join(dir, 'module.toml'));
    if ((await fixtureEnv(name)) !== null) await copyFile(join(MODULES, name, 'env.toml'), join(dir, 'env.toml'));
  }
}
