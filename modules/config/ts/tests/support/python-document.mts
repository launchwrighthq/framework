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

/** The document of `ts` and `python`: what `lw config export` writes. */
export function projectDocument(ts: ConfigRegistry, python: ConfigDocumentEntry[] = pythonEntries): ConfigDocument {
  return mergeConfigDocuments(exportConfigDocument(ts), { version: 1, entries: python });
}

export async function writeDocument(file: string, doc: ConfigDocument): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, configDocumentText(doc));
}
