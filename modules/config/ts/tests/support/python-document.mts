// A config document as `lw config export` writes it for a project with Python keys: the TS export
// of a registry, plus entries that only Python declares.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { type ConfigDocument, type ConfigDocumentEntry, configDocumentText, type ConfigRegistry, exportConfigDocument, mergeConfigDocuments } from '../../src/index.mts';

export const BATCH_KEY = 'gpu.batch_size';
export const LIMIT_FAMILY = 'gpu.limit.{model}';

export const pythonEntries: ConfigDocumentEntry[] = [
  { key: BATCH_KEY, module: 'gpu', scope: 'global', schema: { type: 'integer', minimum: 1 }, default: 8, summary: 'Images in one batch', restart: true },
  { key: LIMIT_FAMILY, module: 'gpu', scope: 'tenant', scopes: ['account', 'tenant'], schema: { type: 'integer' }, default: 2, summary: 'Jobs per model' },
];

/** A family whose members take an object, the text "none" or null, one row per environment. */
export const DAILY_FAMILY = 'gpu.group.{group}.daily';
export const DAILY_KEY = 'gpu.group.video.daily';

export const dailyEntry: ConfigDocumentEntry = {
  key: DAILY_FAMILY,
  module: 'gpu',
  scope: 'global',
  scopes: ['environment'],
  schema: {
    anyOf: [
      { type: 'object', properties: { amount: { type: 'string' }, currency: { type: 'string' } }, required: ['amount', 'currency'], additionalProperties: false },
      { const: 'none' },
      { type: 'null' },
    ],
  },
  default: null,
  summary: 'The daily limit of one group',
};

/** The document of `ts` and `python`: what `lw config export` writes. */
export function projectDocument(ts: ConfigRegistry, python: ConfigDocumentEntry[] = pythonEntries): ConfigDocument {
  return mergeConfigDocuments(exportConfigDocument(ts), { version: 1, entries: python });
}

export async function writeDocument(file: string, doc: ConfigDocument): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, configDocumentText(doc));
}
