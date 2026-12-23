// `lwEnvWriter` starts the `lw` of this process again, here a script that stands in for it.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { lwEnvWriter } from '../../src/commands/tg-ports.mts';

const { argv, execArgv } = process;
let dir: string;

beforeEach(async () => {
  dir = await tmpDir();
  const script = join(dir, 'lw.mjs');
  await writeFile(
    script,
    `import { readFileSync, writeFileSync } from 'node:fs';
     writeFileSync('call.json', JSON.stringify({ flags: process.execArgv, args: process.argv.slice(2), input: readFileSync(0, 'utf8') }));`,
  );
  process.argv = [process.execPath, script];
});

afterEach(() => {
  process.argv = argv;
  process.execArgv = execArgv;
});

it('starts lw with the Node flags of this process, and gives the value on standard input only', async () => {
  process.execArgv = ['--import', 'data:text/javascript,'];
  await lwEnvWriter(dir).set('.env.ci', 'SOME_KEY', 'value-sekret');
  expect(JSON.parse(await readFile(join(dir, 'call.json'), 'utf8'))).toEqual({
    flags: ['--import', 'data:text/javascript,'],
    args: ['env', 'set', 'SOME_KEY', '--file', '.env.ci'],
    input: 'value-sekret\n',
  });
});
