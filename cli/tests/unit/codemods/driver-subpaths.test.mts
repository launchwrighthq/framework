import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { temp } from '../../support/cli.mts';

const MAIN = `import { createApp } from '@launchwrighthq/kernel';
import { AwsSsmDriver, FileSecretsDriver, secretsProvider } from '@launchwrighthq/secrets';
import { S3StorageDriver, storageProvider } from '@launchwrighthq/storage';
import { s3Config } from '@launchwrighthq/storage';
import { SqsQueueDriver } from "@launchwrighthq/queue";
export type { AwsOptions } from '@launchwrighthq/ops';
`;

const MAIN_WANT = `import { createApp } from '@launchwrighthq/kernel';
import { FileSecretsDriver, secretsProvider } from '@launchwrighthq/secrets';
import { AwsSsmDriver } from '@launchwrighthq/secrets/aws';
import { storageProvider } from '@launchwrighthq/storage';
import { S3StorageDriver } from '@launchwrighthq/storage/s3';
import { s3Config } from '@launchwrighthq/storage';
import { SqsQueueDriver } from "@launchwrighthq/queue/sqs";
export type { AwsOptions } from '@launchwrighthq/ops/aws';
`;

const TEST = `import {
  AnthropicChatDriver,
  type ChatCall,
} from '@launchwrighthq/llm';
import { AwsCostSource, AwsStatusProbe } from '@launchwrighthq/ops';
`;

const TEST_WANT = `import { type ChatCall } from '@launchwrighthq/llm';
import { AnthropicChatDriver } from '@launchwrighthq/llm/anthropic';
import { AwsCostSource, AwsStatusProbe } from '@launchwrighthq/ops/aws';
`;

const UNMOVED = `import { FakeSecretsDriver } from '@launchwrighthq/secrets';
import { storeContract } from '@launchwrighthq/secrets/testing';
import { AwsSsmDriver } from '@launchwrighthq/secrets/aws';
`;

async function project(files: Record<string, string>): Promise<string> {
  const root = await temp();
  for (const [file, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, file)), { recursive: true });
    await writeFile(join(root, file), text);
  }
  return root;
}

type Codemod = (ctx: { root: string; from: string; to: string; out: (line: string) => void }) => Promise<void>;
const CODEMOD = fileURLToPath(new URL('../../../../codemods/0.17.0/050-driver-subpaths.mjs', import.meta.url));

async function run(root: string): Promise<string[]> {
  const codemod = ((await import(pathToFileURL(CODEMOD).href)) as { default: Codemod }).default;
  const lines: string[] = [];
  await codemod({ root, from: '0.16.2', to: '0.17.0', out: (line: string) => lines.push(line) });
  return lines;
}

describe('codemod 0.17.0 driver subpaths', () => {
  it('moves each heavy driver name to its subpath and splits a mixed statement', async () => {
    const root = await project({ 'apps/api/src/main.mts': MAIN, 'apps/api/tests/unit/llm.test.mts': TEST });
    expect(await run(root)).toEqual([
      '0.17.0 driver subpaths: moved the driver names of 4 statements in apps/api/src/main.mts',
      '0.17.0 driver subpaths: moved the driver names of 2 statements in apps/api/tests/unit/llm.test.mts',
    ]);
    expect(await readFile(join(root, 'apps/api/src/main.mts'), 'utf8')).toBe(MAIN_WANT);
    expect(await readFile(join(root, 'apps/api/tests/unit/llm.test.mts'), 'utf8')).toBe(TEST_WANT);
  });

  it('leaves the light drivers, the test kits and the subpaths alone', async () => {
    const root = await project({ 'src/secrets.mts': UNMOVED });
    expect(await run(root)).toEqual([]);
    expect(await readFile(join(root, 'src/secrets.mts'), 'utf8')).toBe(UNMOVED);
  });

  it('changes nothing on a second run', async () => {
    const root = await project({ 'apps/api/src/main.mts': MAIN });
    await run(root);
    expect(await run(root)).toEqual([]);
    expect(await readFile(join(root, 'apps/api/src/main.mts'), 'utf8')).toBe(MAIN_WANT);
  });

  it('reports a namespace import that reads a moved name', async () => {
    const root = await project({ 'src/wire.mts': "import * as secrets from '@launchwrighthq/secrets';\nexport const store = new secrets.AwsSsmDriver({});\n" });
    expect(await run(root)).toEqual(['0.17.0 driver subpaths: src/wire.mts reads secrets.AwsSsmDriver: import it from @launchwrighthq/secrets/aws by hand']);
  });
});
