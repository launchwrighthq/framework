import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';

export type UiLibrary = 'solid' | 'react';

/** The UI library of the app in `dir`: `react` when its `package.json` lists `react-dom`, else `solid`. */
export async function uiOfApp(dir: string): Promise<UiLibrary> {
  const file = join(dir, 'package.json');
  let pkg: { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
  try {
    pkg = JSON.parse(await readFile(file, 'utf8')) as typeof pkg;
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return 'solid';
    throw new LaunchwrightError('build.app.package', `${file} cannot be read as JSON.`, { cause, context: { file } });
  }
  return pkg.dependencies?.['react-dom'] !== undefined || pkg.devDependencies?.['react-dom'] !== undefined ? 'react' : 'solid';
}
