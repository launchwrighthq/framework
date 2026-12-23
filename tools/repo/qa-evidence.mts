// The check of an unpacked QA report folder against its ledger. It needs no server and no browser.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { sha256 } from '@launchwrighthq/kernel/fs';
import { filesUnder, pathInside } from './qa-archive.mts';

/** The files of `assets/<slug>/` that the ledger does not list. */
const UNLISTED = ['evidence.lock.json', 'results.jsonl'];

interface LedgerFile {
  path: string;
  sha256: string;
}

function readLedger(file: string): LedgerFile[] {
  if (!existsSync(file)) throw new LaunchwrightError('qa.evidence.ledger', `There is no ledger at ${file}. No row recorded evidence.`);
  let entries: unknown;
  try {
    entries = (JSON.parse(readFileSync(file, 'utf8')) as { entries?: unknown }).entries;
  } catch (cause) {
    throw new LaunchwrightError('qa.evidence.ledger', `The ledger ${file} is not JSON`, { cause });
  }
  if (!Array.isArray(entries)) throw new LaunchwrightError('qa.evidence.ledger', `The ledger ${file} has no entries`);
  return entries as LedgerFile[];
}

export interface EvidenceCheck {
  /** The number of files in the ledger. */
  checked: number;
  /** One line per file that is missing, changed or not in the ledger. */
  problems: string[];
}

/** Compares each evidence file under `dir` with the hash in the ledger of `slug`. */
export function checkEvidence(dir: string, slug: string): EvidenceCheck {
  const assets = `assets/${slug}`;
  const entries = readLedger(join(dir, assets, 'evidence.lock.json'));
  const problems: string[] = [];
  for (const entry of entries) {
    const file = pathInside(dir, entry.path);
    if (!existsSync(file)) problems.push(`${entry.path} is in the ledger and missing on disk`);
    else if (sha256(readFileSync(file)) !== entry.sha256) problems.push(`${entry.path} differs from its hash in the ledger`);
  }
  const listed = new Set([...entries.map((e) => e.path), ...UNLISTED.map((name) => `${assets}/${name}`)]);
  for (const path of filesUnder(join(dir, assets)).map((name) => `${assets}/${name}`)) if (!listed.has(path)) problems.push(`${path} is not in the ledger`);
  return { checked: entries.length, problems };
}
