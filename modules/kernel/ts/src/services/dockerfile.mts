// Reads the text of a Dockerfile: its instructions, its copied paths and the order of its layers.
// The edge build bundles this file, and its shim of `node:path` has no `posix`, so this file imports no path module.
import { commandInstalls, type InstallFamily, scriptInstalls, type InstallCommand } from './install-commands.mts';

export interface DockerInstruction {
  /** The line of the instruction start, from 1. */
  line: number;
  /** The instruction with each continuation joined, no comment line and no heredoc body. */
  text: string;
}

export interface DockerCopy {
  line: number;
  /** The source paths with no leading `./` and no trailing `/`. The whole context is `.`. */
  sources: string[];
  /** The stage, image or context of `--from`. */
  from?: string;
}

export type LayerRule = 'image.layer-order' | 'image.stamp-order';

export interface LayerFinding {
  rule: LayerRule;
  /** The line of the `RUN` that installs. */
  line: number;
  /** The line of the `COPY`, the `ADD` or the `ARG` that causes the finding. */
  causeLine: number;
  message: string;
  /** The reason of the `lw-allow` comment that turns the finding off. */
  allowed?: string;
}

/** A file or a folder of the build context that a `COPY` source matches. The path is relative to the context. */
export interface LayerMatch {
  path: string;
  folder: boolean;
}

interface ParsedInstruction extends DockerInstruction {
  /** The last line of the instruction, a heredoc body included. */
  end: number;
  heredocs: string[];
}

interface Cause {
  line: number;
  what: string;
}

/** What the layers of a stage hold so far. A stage that starts from another stage starts with a copy. */
interface StageState {
  installs: Set<InstallFamily>;
  source?: Cause;
  stamp?: Cause;
}

const ALLOW = /#\s*lw-allow\s+(image\.[a-z-]+)\s*:\s*(.*?)\s*$/;
const STAMP_ARGS = new Set(['LW_VERSION', 'LW_RELEASE', 'LW_COMMIT', 'LW_BUILT_AT']);
const MANIFEST = /^(?:package\.json|package-lock\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|yarn\.lock|pyproject\.toml|uv\.lock|requirements.*\.txt|setup\.py|\.pnpmfile\.c?js|\.npmrc)$/;
/** Root folders that hold install inputs, not source. */
const INSTALL_FOLDERS = new Set(['vendor', 'patches']);
const CODE_FILE = /\.(?:[cm]?[jt]sx?|pyi?|vue|svelte|astro|css|scss|less|html?|go|rs|rb|php|java|kts?|cs|swift|c|h|cc|cpp|hpp|ex|exs|lua|sh|sql|graphql|proto)$/i;
const APP_PATH = /\$(?:LW_APP_PATH\b|\{LW_APP_PATH(?::?-[^}]*)?\})/g;
const REMOTE = /^(?:[a-z][a-z\d+.-]*:\/\/|git@)/i;
const HEREDOC = /^\d*<<(-?)([^<]+)$/;

/** The words of an instruction, split at white space outside quotes. The quotes stay. */
function rawWords(text: string): string[] {
  return text.match(/(?:"(?:\\.|[^"\\])*"|'[^']*'|\\.|[^\s"'\\]|["'\\])+/g) ?? [];
}

function unquote(word: string): string {
  return word.replace(/["']/g, '');
}

/** The escape character that a parser directive at the top of the file sets, or the backslash. */
function escapeCharacter(lines: readonly string[]): string {
  for (const line of lines) {
    const directive = /^\s*#\s*([a-z]+)\s*=\s*(\S+)\s*$/i.exec(line);
    if (directive === null) return '\\';
    if (directive[1]?.toLowerCase() === 'escape') return directive[2] ?? '\\';
  }
  return '\\';
}

/** The body of a heredoc that starts at line index `start`, and the index after its end word. */
function heredocBody(lines: readonly string[], start: number, name: string, tabs: boolean): { body: string; next: number } {
  const body: string[] = [];
  let at = start;
  for (; at < lines.length; at += 1) {
    const line = tabs ? (lines[at] ?? '').replace(/^\t+/, '') : (lines[at] ?? '');
    if (line === name) return { body: body.join('\n'), next: at + 1 };
    body.push(line);
  }
  return { body: body.join('\n'), next: at };
}

function parse(text: string): ParsedInstruction[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const escape = escapeCharacter(lines);
  const continued = escape === '`' ? /(^|[^`])`[ \t]*$/ : /(^|[^\\])\\[ \t]*$/;
  const out: ParsedInstruction[] = [];
  let at = 0;
  while (at < lines.length) {
    const start = at;
    let joined = '';
    let open = true;
    while (open && at < lines.length) {
      const line = lines[at] ?? '';
      at += 1;
      if (line.trim() === '' || line.trimStart().startsWith('#')) {
        if (joined === '') break;
        continue;
      }
      open = continued.test(line);
      joined += open ? line.replace(continued, '$1') : line;
    }
    if (joined.trim() === '') continue;
    const instruction: ParsedInstruction = { line: start + 1, text: joined.trim(), end: at, heredocs: [] };
    if (/^(?:RUN|COPY|ADD)\s/i.test(instruction.text)) {
      for (const word of rawWords(instruction.text)) {
        const heredoc = HEREDOC.exec(word);
        if (heredoc === null) continue;
        const { body, next } = heredocBody(lines, at, unquote(heredoc[2] ?? ''), heredoc[1] === '-');
        instruction.heredocs.push(body);
        at = next;
      }
      instruction.end = at;
    }
    out.push(instruction);
  }
  return out;
}

/** The keyword of an instruction in upper case, its leading `--` flags and the text after them. */
function split(text: string): { keyword: string; flags: string[]; rest: string } {
  const [keyword = ''] = /^\S+/.exec(text) ?? [];
  let rest = text.slice(keyword.length).trimStart();
  const flags: string[] = [];
  for (let flag = /^--\S+/.exec(rest); flag !== null; flag = /^--\S+/.exec(rest)) {
    flags.push(flag[0]);
    rest = rest.slice(flag[0].length).trimStart();
  }
  return { keyword: keyword.toUpperCase(), flags, rest };
}

/** The words of the JSON form of an instruction, or undefined for the shell form. */
function jsonWords(rest: string): string[] | undefined {
  if (!rest.startsWith('[')) return undefined;
  try {
    const value: unknown = JSON.parse(rest);
    return Array.isArray(value) && value.every((v) => typeof v === 'string') ? value : undefined;
  } catch (err) {
    // Docker reads a list that is no JSON as the shell form.
    if (err instanceof SyntaxError) return undefined;
    throw err;
  }
}

/** `path` from the context root, with no `.`, no `..` and no empty segment. The root is `.`. */
function normalizePath(path: string): string {
  const kept: string[] = [];
  for (const segment of path.split('/')) {
    if (segment === '..') kept.pop();
    else if (segment !== '' && segment !== '.') kept.push(segment);
  }
  return kept.join('/') || '.';
}

/** A source path from the context root. Docker resolves a leading `/` and `..` inside the context. */
function sourcePath(source: string, from: string | undefined): string {
  if (REMOTE.test(source)) return source;
  // A build arg can hold several segments, so a `..` after it stays for the caller that knows its value.
  if (source.includes('$') && from === undefined) return source.replace(/^(?:\.{0,2}\/)+/, '').replace(/\/+$/, '');
  if (from !== undefined) return source.replace(/^(?:\.\/)+/, '').replace(/(.)\/+$/, '$1') || '.';
  return normalizePath(source);
}

function copyOf(instruction: DockerInstruction): DockerCopy | undefined {
  const { keyword, flags, rest } = split(instruction.text);
  if (keyword !== 'COPY' && keyword !== 'ADD') return undefined;
  const from = flags.find((f) => f.startsWith('--from='))?.slice('--from='.length);
  const words = jsonWords(rest) ?? rawWords(rest).filter((w) => !HEREDOC.test(w)).map(unquote);
  // A heredoc is a source too, so the last word is the target in each form.
  const sources = words.slice(0, -1).map((w) => sourcePath(w, from));
  return { line: instruction.line, sources, ...(from === undefined ? {} : { from: unquote(from) }) };
}

/** The instructions of a Dockerfile, in order. */
export function dockerInstructions(text: string): DockerInstruction[] {
  return parse(text).map(({ line, text: joined }) => ({ line, text: joined }));
}

/** Each `COPY` and `ADD` of a Dockerfile, in order. The JSON form counts too. */
export function dockerCopies(text: string): DockerCopy[] {
  return parse(text).flatMap((instruction) => copyOf(instruction) ?? []);
}

/** True for a dependency manifest or a lockfile, such as `package.json`, in any folder. */
export function isManifestFile(path: string): boolean {
  return MANIFEST.test(path.replace(/\/+$/, '').split('/').at(-1) ?? '');
}

/** `source` with the build arg `LW_APP_PATH` replaced by `appPath`. */
export function withAppPath(source: string, appPath: string): string {
  return source.replace(APP_PATH, () => appPath);
}

/** True for a path that an install reads: a manifest, or a path in `vendor/` or `patches/`. */
function isInstallInput(path: string): boolean {
  return INSTALL_FOLDERS.has(path.split('/')[0] ?? '') || isManifestFile(path);
}

/**
 * True when a copied path brings source into the image: the whole context, a folder that is no
 * install input, or a glob that matches such a folder or a code file. A file with its full name is no source.
 */
function isSource(path: string, matches: (source: string) => readonly LayerMatch[]): boolean {
  if (path === '.') return true;
  if (REMOTE.test(path)) return false;
  // `check.mj[s]` and `check.mjs*` are the forms of one file that may be absent.
  const named = path.replace(/\[([^\]!^-])\]/g, '$1').replace(/[*?]+$/, '');
  if (isInstallInput(named)) return false;
  if (path.includes('$')) {
    // Only the name can tell what a path with a build arg holds.
    const last = named.split('/').at(-1) ?? '';
    return !/.\.[^.$]+$/.test(last) || (/[*?]/.test(last) && CODE_FILE.test(last));
  }
  return matches(path).some((m) => !isInstallInput(m.path) && (m.folder || (m.path !== named && m.path !== path && CODE_FILE.test(m.path))));
}

/** The installs of a `RUN` instruction, those in the heredoc script of a shell included. */
function runInstalls(instruction: ParsedInstruction): InstallCommand[] {
  const { rest } = split(instruction.text);
  const json = jsonWords(rest);
  if (json !== undefined) return commandInstalls(json);
  const command = rawWords(rest).filter((w) => !HEREDOC.test(w));
  const installs = scriptInstalls(rest);
  if (command.length > 0 && !/^(?:\/\S*\/)?(?:ba|da|a|z)?sh$/.test(command[0] ?? '')) return installs;
  const scripts = instruction.heredocs.filter((body) => !body.startsWith('#!') || /^#!.*sh\b/.test(body));
  return [...installs, ...scripts.flatMap(scriptInstalls)];
}

/** The reason of the `lw-allow` comment for `rule` in the instruction or on the line above it. */
function allowReason(lines: readonly string[], instruction: ParsedInstruction, rule: LayerRule): string | undefined {
  const above = lines[instruction.line - 2] ?? '';
  // A trailing comment of the instruction above belongs to that instruction.
  const own = lines.slice(instruction.line - 1, instruction.end);
  for (const line of above.trimStart().startsWith('#') ? [above, ...own] : own) {
    const found = ALLOW.exec(line);
    if (found?.[1] === rule && (found[2] ?? '') !== '') return found[2];
  }
  return undefined;
}

function layerMessage(rule: LayerRule, install: string, line: number, cause: Cause): string {
  const where = `${install} on line ${line} runs after ${cause.what} on line ${cause.line}`;
  if (rule === 'image.stamp-order') return `${where}, so each release installs the dependencies again: move the LW_* build args below the install`;
  return `${where}, so each source change installs the dependencies again: copy only the manifests, the lockfile, vendor/ and patches/ before the install, and the source after it`;
}

/** The stamp build arg that an `ARG` instruction declares, if any. */
function stampArg(rest: string): string | undefined {
  return rawWords(rest).map((w) => unquote(w).replace(/=.*$/s, '')).find((name) => STAMP_ARGS.has(name));
}

/** The state of the stage that a `FROM` starts, stored in `stages` under the name of the stage. */
function startStage(rest: string, stages: Map<string, StageState>): StageState {
  const [base = '', as, name] = rawWords(rest).map(unquote);
  const parent = stages.get(base.toLowerCase());
  // A child stage inherits the layers and the build args of its parent stage.
  const state: StageState = { ...parent, installs: new Set(parent?.installs) };
  if (as?.toLowerCase() === 'as' && name !== undefined) stages.set(name.toLowerCase(), state);
  return state;
}

/**
 * The dependency installs of a Dockerfile that run after a copy of source or after a build arg of
 * the release stamp. Each install after the stamp counts. After source, only the first install of a
 * package manager in a stage and its parent stages counts, because a later one installs the project
 * packages. An install of named packages is judged but is not the first install. `appPath` is the
 * value of the build arg `LW_APP_PATH`. `matches` gives the files and folders of the build context
 * that a source names, a plain path or a glob. It never gets the whole context, a URL or a path with
 * another build arg. A finding with `allowed` is off.
 */
export function dockerLayerFindings(text: string, opts: { matches: (source: string) => readonly LayerMatch[]; appPath?: string }): LayerFinding[] {
  const { matches, appPath } = opts;
  const inContext = (source: string): string => (appPath === undefined ? source : sourcePath(withAppPath(source, appPath), undefined));
  const lines = text.split(/\r?\n/);
  const stages = new Map<string, StageState>();
  const findings: LayerFinding[] = [];
  let state: StageState | undefined;
  for (const instruction of parse(text)) {
    const { keyword, rest } = split(instruction.text);
    if (keyword === 'FROM') state = startStage(rest, stages);
    if (state === undefined) continue;
    const copy = copyOf(instruction);
    if (copy !== undefined && copy.from === undefined) {
      const source = copy.sources.find((path) => isSource(inContext(path), matches));
      if (source !== undefined) state.source ??= { line: copy.line, what: `the ${keyword} of ${source === '.' ? 'the whole context' : source}` };
    }
    const stamp = keyword === 'ARG' ? stampArg(rest) : undefined;
    if (stamp !== undefined) state.stamp ??= { line: instruction.line, what: `ARG ${stamp}` };
    for (const install of keyword === 'RUN' ? runInstalls(instruction) : []) {
      const source = state.installs.has(install.family) ? undefined : state.source;
      if (!install.packagesOnly) state.installs.add(install.family);
      for (const [rule, cause] of [['image.layer-order', source], ['image.stamp-order', state.stamp]] as const) {
        if (cause === undefined) continue;
        const allowed = allowReason(lines, instruction, rule);
        const message = layerMessage(rule, install.name, instruction.line, cause);
        findings.push({ rule, line: instruction.line, causeLine: cause.line, message, ...(allowed === undefined ? {} : { allowed }) });
      }
    }
  }
  return findings;
}
