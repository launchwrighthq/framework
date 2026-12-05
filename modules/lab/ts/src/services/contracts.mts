// Writes `contracts/lab/*.schema.json` from the zod schemas. `pnpm lab-contracts` runs it from the
// repository root, and `--print` prints the files as one JSON object in place of writing them.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from '@launchwrighthq/kernel';
import { answerRecord } from './answer.mts';
import { labMeta } from './meta.mts';
import { runRecord } from './run.mts';

export const CONTRACT_BASE = 'https://launchwright.dev/contracts/lab/';

const EXAMPLES: Record<string, unknown> = {
  'meta.schema.json': {
    title: 'Pricing page layout',
    type: 'ui',
    status: 'picked',
    question: 'Which pricing layout sells the monthly plan?',
    variants: [
      { id: 'current', name: 'Today' },
      { id: 'a', name: 'Plan cards', caption: 'One card per plan' },
    ],
    ask: { kind: 'choice', question: 'Which variant would you ship?' },
    picked: ['a'],
    note: 'cards, with the button of current',
  },
  'answer.schema.json': {
    item: 'main',
    kind: 'choice',
    value: 'a',
    person: 'ann',
    at: '2026-11-24T15:30:00.000Z',
    files: { 'lab/pricing-page/variants/a.tsx': '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08' },
  },
  'run.schema.json': {
    id: '20261124-1530-abc12345',
    commit: 'abc12345',
    startedAt: '2026-11-24T15:30:00.000Z',
    finishedAt: '2026-11-24T15:32:10.000Z',
    variants: ['current', 'small'],
    inputs: { 'cases.jsonl': '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08' },
    flags: { allowNetwork: true, maxUsd: 0.1 },
    result: { variants: { current: { score: 0.9, totalUsd: 0.04 }, small: { score: 0.8, totalUsd: 0.01 } }, totalUsd: 0.05 },
  },
};

const SCHEMAS: Record<string, { title: string; schema: z.ZodType }> = {
  'meta.schema.json': { title: 'The meta.json of one lab experiment', schema: labMeta },
  'answer.schema.json': { title: 'One stored answer of one person about one item', schema: answerRecord },
  'run.schema.json': { title: 'The run.json of one run of a data or model experiment', schema: runRecord },
};

/** The JSON Schema of one contract file, with its `$id` and one example. */
function contractDocument(name: string, title: string, schema: z.ZodType): Record<string, unknown> {
  const { $schema, ...body } = z.toJSONSchema(schema, { target: 'draft-2020-12' }) as Record<string, unknown>;
  return { $schema, $id: `${CONTRACT_BASE}${name}`, title, ...body, examples: [EXAMPLES[name]] };
}

/** The text of each file of `contracts/lab/`, by file name. */
export function labContracts(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(SCHEMAS).map(([name, { title, schema }]) => [name, `${JSON.stringify(contractDocument(name, title, schema), null, 2)}\n`]),
  );
}

/** Writes every file of `labContracts()` into `<root>/contracts/lab/`. */
export function writeLabContracts(root: string): string[] {
  const dir = join(root, 'contracts', 'lab');
  mkdirSync(dir, { recursive: true });
  return Object.entries(labContracts()).map(([name, text]) => {
    writeFileSync(join(dir, name), text);
    return join('contracts', 'lab', name);
  });
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes('--print')) process.stdout.write(`${JSON.stringify(labContracts())}\n`);
  else for (const path of writeLabContracts(process.cwd())) process.stdout.write(`wrote ${path}\n`);
}
