// A TS data run in this process: `transform(input)` of each `variants/<id>.mts`. A variant gives
// `{rows, metrics}`. The ledger keeps the metrics and the first `MAX_ROWS` rows of each variant.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { type Clock, LaunchwrightError, messageOf, z } from '@launchwrighthq/kernel';
import { hashFile } from '@launchwrighthq/kernel/fs';
import { namesIn } from './folder.mts';
import { appendRecord, type LedgerRecord, readRecords, stopRequested } from './ledger.mts';
import type { RunRecord } from './run.mts';

export const MAX_ROWS = 200;

const transformResult = z.object({
  rows: z.array(z.unknown()),
  metrics: z.record(z.string().min(1), z.number().nullable()).default({}),
});

export type DataLanguage = 'ts' | 'py';

/** The language of the variants. A mix of `.mts` and `.py` fails, and so does a variant without its file. */
export async function dataLanguage(dir: string, ids: string[]): Promise<DataLanguage> {
  const files = await namesIn(join(dir, 'variants'), 'file');
  const has = (ext: string): boolean => files.some((name) => name.endsWith(ext));
  if (has('.mts') && has('.py')) {
    throw new LaunchwrightError('lab.data.mixed', `${join(dir, 'variants')} mixes .mts and .py: one experiment uses one language`, { context: { dir } });
  }
  const lang: DataLanguage = has('.py') ? 'py' : 'ts';
  const ext = lang === 'py' ? '.py' : '.mts';
  const missing = ids.find((id) => !files.includes(`${id}${ext}`));
  if (missing) throw new LaunchwrightError('lab.data.variant', `variant ${missing} has no file variants/${missing}${ext}`, { context: { dir, variant: missing } });
  return lang;
}

/** `transform` of a variant file. The file hash in the URL loads an edited file again. */
async function transformOf(file: string, id: string): Promise<(input: unknown) => unknown> {
  let mod: { transform?: unknown };
  try {
    mod = (await import(`${pathToFileURL(file).href}?sha256=${await hashFile(file)}`)) as { transform?: unknown };
  } catch (cause) {
    throw new LaunchwrightError('lab.code.load', `variants/${id}.mts failed to import: ${messageOf(cause)}`, { cause, context: { file } });
  }
  if (typeof mod.transform !== 'function') throw new LaunchwrightError('lab.code.load', `variants/${id}.mts exports no transform()`, { context: { file } });
  return mod.transform as (input: unknown) => unknown;
}

async function runVariant(dir: string, id: string, input: Record<string, unknown>): Promise<z.infer<typeof transformResult>> {
  const transform = await transformOf(join(dir, 'variants', `${id}.mts`), id);
  let got: unknown;
  try {
    got = await transform(structuredClone(input));
  } catch (cause) {
    throw new LaunchwrightError('lab.data.transform', `transform of ${id} failed: ${messageOf(cause)}`, { cause, context: { variant: id } });
  }
  const parsed = transformResult.safeParse(got);
  if (!parsed.success) throw new LaunchwrightError('lab.data.result', `transform of ${id} gave no {rows, metrics}: ${parsed.error.message}`, { context: { variant: id } });
  return parsed.data;
}

/** Runs each variant that the ledger lacks. Gives `marker` when the stop marker ends the run. */
export async function runTsData(dir: string, run: string, ids: string[], input: Record<string, unknown>, deps: { clock: Clock; out: (line: string) => void }): Promise<'marker' | null> {
  const done = new Set((await readRecords(run)).map((r) => r.unit));
  for (const id of ids) {
    if (done.has(`data:${id}`)) continue;
    if (await stopRequested(run)) return 'marker';
    const { rows, metrics } = await runVariant(dir, id, input);
    await appendRecord(run, { unit: `data:${id}`, variant: id, metrics, rowCount: rows.length, rows: rows.slice(0, MAX_ROWS), at: deps.clock.date().toISOString() });
    deps.out(`${id}: ${rows.length} rows`);
  }
  return null;
}

/** `result` of `run.json`: the metrics of each variant and its row count. */
export function dataResult(records: LedgerRecord[], ids: string[]): RunRecord['result'] {
  const variants: RunRecord['result']['variants'] = {};
  for (const r of records) {
    const id = r.variant as string;
    if (r.unit.startsWith('data:') && ids.includes(id)) variants[id] = { ...(r.metrics as Record<string, number | null>), rowCount: r.rowCount as number };
  }
  return { variants, totalUsd: 0 };
}
