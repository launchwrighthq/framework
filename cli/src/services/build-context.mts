// The files and folders of a Docker build context that a `COPY` source matches, read from disk.
import { type Dirent, readdirSync } from 'node:fs';
import { join, posix } from 'node:path';
import { copyPattern, type LayerMatch } from '@launchwrighthq/kernel';
import { pathKindSync, readTextOrNull } from '@launchwrighthq/kernel/fs';
import { SKIP_DIRS } from '../files.mts';
import { CliError } from '../registry.mts';

interface IgnoreLine {
  path: string;
  pattern: RegExp;
  /** True for a `!` line, which adds a path again. */
  keeps: boolean;
}

/** The lines of a `.dockerignore`, or of a `.gitignore` when `kind` is `git`. A wrong pattern is left out: Docker refuses the build with it. */
function ignoreLines(text: string, kind: 'docker' | 'git'): IgnoreLine[] {
  return text.split(/\r?\n/).flatMap((raw) => {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) return [];
    const keeps = line.startsWith('!');
    const written = line.slice(keeps ? 1 : 0).trim();
    // Git matches a name with no slash at each depth. Docker counts each line from the context.
    const isAnyDepth = kind === 'git' && !written.replace(/\/+$/, '').includes('/');
    const path = posix.normalize(`/${isAnyDepth ? '**/' : ''}${written}`).replace(/^\/+|\/+$/g, '');
    const pattern = copyPattern(path);
    return path === '' || pattern === undefined ? [] : [{ path, pattern, keeps }];
  });
}

/** The index of the last line that matches `path` or a folder above it, or -1. */
function decidingLine(path: string, lines: readonly IgnoreLine[]): number {
  const segments = path.split('/');
  const starts = segments.map((_, i) => segments.slice(0, i + 1).join('/'));
  return lines.findLastIndex((line) => starts.some((start) => line.pattern.test(start)));
}

function isIgnored(path: string, lines: readonly IgnoreLine[]): boolean {
  return lines[decidingLine(path, lines)]?.keeps === false;
}

function readFolder(folder: string): Dirent[] {
  try {
    return readdirSync(folder, { withFileTypes: true });
  } catch (cause) {
    throw new CliError(`cannot read the folder ${folder} of a build context: add it to .dockerignore, or make it readable`, { cause, exitCode: 1 });
  }
}

/** The pattern of each segment of a glob, up to a double star. No pattern means that each name matches. */
function segmentPatterns(glob: string): Array<RegExp | undefined> {
  const segments = glob.split('/');
  const deep = segments.findIndex((segment) => segment.includes('**'));
  return segments.map((segment, i) => (deep !== -1 && i >= deep ? undefined : copyPattern(segment)));
}

/** True when the pattern of `line` can match a path below `folder`. */
function reachesBelow(folder: string, line: IgnoreLine): boolean {
  const names = folder.split('/');
  const segments = segmentPatterns(line.path);
  return (line.path.includes('**') || segments.length > names.length) && names.every((name, i) => segments[i]?.test(name) !== false);
}

/** True when the build context has none of the folder: no line after the one that leaves it out adds a path below it again. */
function isFolderIgnored(folder: string, lines: readonly IgnoreLine[]): boolean {
  return isIgnored(folder, lines) && !lines.slice(decidingLine(folder, lines) + 1).some((line) => line.keeps && reachesBelow(folder, line));
}

/**
 * Gives the function that finds what a `COPY` source matches in the folder `context`: a plain path
 * or a glob. It enters only the folders that the glob can reach, and none of `SKIP_DIRS`. It leaves out
 * the paths of `<dockerfile>.dockerignore`, or else of `.dockerignore`. A glob also leaves out the paths of
 * the `.gitignore` in `context`, because a deploy builds from a commit. A matched folder stands for all
 * its files, also when a `!` line keeps only some of them. A linked folder is not entered.
 */
export async function contextMatches(context: string, dockerfile: string): Promise<(source: string) => LayerMatch[]> {
  const ignored = ignoreLines((await readTextOrNull(`${dockerfile}.dockerignore`)) ?? (await readTextOrNull(join(context, '.dockerignore'))) ?? '', 'docker');
  const untracked = ignoreLines((await readTextOrNull(join(context, '.gitignore'))) ?? '', 'git');
  const folders = new Map<string, Dirent[]>();
  const entriesOf = (folder: string): Dirent[] => {
    const entries = folders.get(folder) ?? readFolder(join(context, folder)).filter((entry) => !SKIP_DIRS.has(entry.name));
    folders.set(folder, entries);
    return entries;
  };

  const globMatches = (glob: string, pattern: RegExp): LayerMatch[] => {
    const out: LayerMatch[] = [];
    const segments = segmentPatterns(glob);
    const isDeep = glob.includes('**');
    const visit = (folder: string, depth: number): void => {
      for (const entry of entriesOf(folder)) {
        const path = folder === '' ? entry.name : `${folder}/${entry.name}`;
        if (isIgnored(path, untracked)) continue;
        const isLeftOut = entry.isDirectory() ? isFolderIgnored(path, ignored) : isIgnored(path, ignored);
        if (!isLeftOut && pattern.test(path)) {
          const isFolder = entry.isDirectory() || (entry.isSymbolicLink() && pathKindSync(join(context, path)) === 'dir');
          out.push({ path, folder: isFolder });
        } else if (entry.isDirectory() && !isLeftOut && (isDeep || depth + 1 < segments.length) && segments[depth]?.test(entry.name) !== false) {
          visit(path, depth + 1);
        }
      }
    };
    visit('', 0);
    return out;
  };

  return (source) => {
    // A name with brackets can stand in a COPY as it is.
    const kind = pathKindSync(join(context, source));
    const isLeftOut = kind === 'dir' ? isFolderIgnored(source, ignored) : isIgnored(source, ignored);
    if (kind !== 'missing' && !isLeftOut) return [{ path: source, folder: kind === 'dir' }];
    const pattern = /[*?[\\]/.test(source) ? copyPattern(source) : undefined;
    return pattern === undefined || pathKindSync(context) !== 'dir' ? [] : globMatches(source, pattern);
  };
}
