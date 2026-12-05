// The baseline of the domain rules: domains-baseline.json at the project root lists accepted
// findings as { rule, file, target }. Warnings never enter it.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isFile, requireText } from '../../files.mts';
import { CliError } from '../../registry.mts';
import type { DomainFinding, DomainResult } from './types.mts';

export const BASELINE = 'domains-baseline.json';

interface Entry {
  rule: string;
  file: string;
  target?: string;
}

function keyOf(e: Entry): string {
  return JSON.stringify([e.rule, e.file, e.target ?? '']);
}

/** The entry of a finding. A finding with no target, such as a manifest error, keys on its message. */
function entryOf(f: DomainFinding): Entry {
  return { rule: f.rule, file: f.file, target: f.target ?? f.message };
}

function isEntry(value: unknown): value is Entry {
  if (typeof value !== 'object' || value === null) return false;
  const e = value as Record<string, unknown>;
  return typeof e.rule === 'string' && typeof e.file === 'string' && (e.target === undefined || typeof e.target === 'string');
}

async function readBaseline(root: string): Promise<Entry[]> {
  const path = join(root, BASELINE);
  if (!(await isFile(path))) return [];
  const text = await requireText(path);
  let entries: unknown;
  try {
    entries = JSON.parse(text);
  } catch (cause) {
    throw new CliError(`${BASELINE} is not valid JSON; run lw check --baseline to write it again`, { cause, exitCode: 1 });
  }
  if (!Array.isArray(entries) || !entries.every(isEntry)) throw new CliError(`${BASELINE} must be a list of { rule, file, target } entries; run lw check --baseline to write it again`, { exitCode: 1 });
  return entries;
}

/** Writes the failing findings as the new baseline. A project with no finding and no file gets no file. */
async function writeBaseline(root: string, failing: DomainFinding[]): Promise<number> {
  const entries = new Map<string, Entry>();
  for (const f of failing) entries.set(keyOf(entryOf(f)), entryOf(f));
  const sorted = [...entries.values()].sort((a, b) => keyOf(a).localeCompare(keyOf(b)));
  if (sorted.length > 0 || (await isFile(join(root, BASELINE)))) await writeFile(join(root, BASELINE), `${JSON.stringify(sorted, null, 2)}\n`);
  return sorted.length;
}

/**
 * With `write`, the baseline becomes the failing findings and only the warnings stay. Without it,
 * a listed finding is accepted and an entry that matches no finding is `domain.baseline.stale`.
 */
export async function applyBaseline(root: string, findings: DomainFinding[], write: boolean): Promise<DomainResult> {
  const warnings = findings.filter((f) => f.level === 'warning');
  const failing = findings.filter((f) => f.level !== 'warning');
  if (write) return { findings: warnings, accepted: await writeBaseline(root, failing) };
  const listed = new Map((await readBaseline(root)).map((e) => [keyOf(e), e]));
  const matched = new Set<string>();
  const out = [...warnings];
  let accepted = 0;
  for (const f of failing) {
    const key = keyOf(entryOf(f));
    if (!listed.has(key)) out.push(f);
    else {
      accepted += 1;
      matched.add(key);
    }
  }
  for (const [key, e] of listed) {
    if (matched.has(key)) continue;
    out.push({ file: BASELINE, rule: 'domain.baseline.stale', target: key, message: `entry ${e.rule} on ${e.file}${e.target === undefined ? '' : ` (${e.target})`} matches no finding; run lw check --baseline to remove it` });
  }
  return { findings: out, accepted };
}
