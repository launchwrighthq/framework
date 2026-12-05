// Text edits of the `launchwright-<m> = <value>` lines of `[tool.uv.sources]`. They keep every
// other line and comment of `pyproject.toml` as it is.
import { CliError } from '../registry.mts';

const HEADER = /^\[tool\.uv\.sources\][ \t]*$/m;
const ENTRY = /^(launchwright-[a-z0-9-]+)[ \t]*=[ \t]*(.*?)[ \t]*$/;

/** The start and end offsets of the lines of `[tool.uv.sources]`, or null when the table is missing. */
function sourcesBody(text: string): { start: number; end: number } | null {
  const header = HEADER.exec(text);
  if (header === null) return null;
  const start = header.index + header[0].length;
  const next = /^[ \t]*\[/m.exec(text.slice(start));
  return { start, end: next === null ? text.length : start + next.index };
}

/** The value text of each `launchwright-<m>` line of `[tool.uv.sources]`, by package name. */
export function launchwrightSources(text: string): Map<string, string> {
  const out = new Map<string, string>();
  const body = sourcesBody(text);
  if (body === null) return out;
  for (const line of text.slice(body.start, body.end).split('\n')) {
    const m = ENTRY.exec(line);
    if (m?.[1] && m[2] !== undefined) out.set(m[1], m[2]);
  }
  return out;
}

/** The uv source of a package folder: an editable path source. */
export function pathSource(path: string): string {
  return `{ path = ${JSON.stringify(path)}, editable = true }`;
}

/**
 * `text` with each package of `values` set to its value text. A null value removes the line. A
 * package with no line gets one at the end of `[tool.uv.sources]`, and the table is added when it
 * is missing.
 */
export function setSources(text: string, values: Record<string, string | null>): string {
  const body = sourcesBody(text);
  const left = new Map(Object.entries(values));
  const lines = body === null ? [] : text.slice(body.start, body.end).split('\n');
  const kept: string[] = [];
  for (const line of lines) {
    const name = ENTRY.exec(line)?.[1];
    if (name === undefined || !left.has(name)) {
      kept.push(line);
      continue;
    }
    const value = left.get(name);
    left.delete(name);
    if (value !== null && value !== undefined) kept.push(`${name} = ${value}`);
  }
  const added = [...left].filter(([, v]) => v !== null).map(([name, v]) => `${name} = ${v as string}`);
  if (body === null) return added.length === 0 ? text : `${text}${text.endsWith('\n') ? '' : '\n'}\n[tool.uv.sources]\n${added.join('\n')}\n`;
  // The first line is the rest of the header line, so it stays first.
  const trailing: string[] = [];
  while (kept.length > 1 && kept.at(-1)?.trim() === '') trailing.unshift(kept.pop() as string);
  return `${text.slice(0, body.start)}${[...kept, ...added, ...trailing].join('\n')}${text.slice(body.end)}`;
}

/**
 * Throws CliError when a package of `names` has a uv source that is not a `launchwright-<m> = ...`
 * line, such as a `[tool.uv.sources.launchwright-kernel]` table: link mode cannot edit it.
 */
export function assertLineSources(text: string, sources: Record<string, unknown>, names: string[]): void {
  const lines = launchwrightSources(text);
  const other = names.filter((n) => sources[n] !== undefined && !lines.has(n));
  if (other.length > 0) throw new CliError(`pyproject.toml: write the uv source of ${other.join(', ')} as one line in [tool.uv.sources], so lw install can link it`);
}
