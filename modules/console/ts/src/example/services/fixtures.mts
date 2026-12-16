// The recorded fixtures of an example, read from its folder for the demo build.
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type DemoFixture, loadFixtures } from '@launchwrighthq/http/demo';
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';

function fixtureError(dir: string, problem: string, cause?: unknown): LaunchwrightError {
  return new LaunchwrightError('console.example.fixtures', `The example fixture folder ${dir} ${problem}. Record the fixtures with lw example record <name>.`, {
    ...(cause === undefined ? {} : { cause }),
    context: { dir },
  });
}

/**
 * The fixtures of each `*.json` file in `dir`, in file name order. Throws
 * `console.example.fixtures` for a folder that does not exist, holds no fixture, or holds a file
 * that is not JSON, and `http.demo.fixture` for a file of the wrong shape.
 */
export async function readExampleFixtures(dir: string): Promise<DemoFixture[]> {
  let names: string[];
  try {
    names = (await readdir(dir)).filter((name) => name.endsWith('.json')).sort();
  } catch (cause) {
    throw fixtureError(dir, 'cannot be read', cause);
  }
  if (names.length === 0) throw fixtureError(dir, 'holds no fixture');
  const files: Record<string, unknown> = {};
  for (const name of names) {
    const text = await readFile(join(dir, name), 'utf8');
    try {
      files[name] = JSON.parse(text) as unknown;
    } catch (cause) {
      throw fixtureError(dir, `has ${name}, which is not JSON`, cause);
    }
  }
  return loadFixtures(files);
}
