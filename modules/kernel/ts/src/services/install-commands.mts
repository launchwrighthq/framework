// Finds the dependency installs in a shell script, such as the text of a `RUN` instruction.

/** The package managers that the layer check tells apart. uv and pip fill one Python environment. */
export type InstallFamily = 'npm' | 'pnpm' | 'yarn' | 'python';

export interface InstallCommand {
  family: InstallFamily;
  /** The command in short form, such as `npm ci`. */
  name: string;
  /** True when the command names each package, so it installs no manifest and no project. */
  packagesOnly: boolean;
}

const SEPARATORS = new Set(['&', '|', ';', '(', ')', '\n']);
const KEYWORDS = new Set(['if', 'then', 'elif', 'else', 'while', 'until', 'do', '!', '{']);
/** Commands that run the command after them: their flags with a value, and the words before that command. */
const WRAPPERS: Readonly<Record<string, { values?: readonly string[]; words?: number }>> = {
  sudo: { values: ['-u', '--user', '-g', '--group'] },
  env: { values: ['-u', '--unset', '-C', '--chdir'] },
  exec: { values: ['-a'] },
  command: {},
  corepack: {},
  npx: {},
  timeout: { values: ['-k', '--kill-after', '-s', '--signal'], words: 1 },
  nice: { values: ['-n', '--adjustment'] },
  ionice: { values: ['-c', '--class', '-n', '--classdata'] },
  nohup: {},
  setsid: {},
  stdbuf: { values: ['-i', '-o', '-e'] },
  time: { values: ['-f', '-o'] },
  gosu: { words: 1 },
  'su-exec': { words: 1 },
};
const SHELLS = new Set(['sh', 'bash', 'ash', 'dash', 'zsh', 'su']);
/** Flags before or after a subcommand whose value is the next word. */
const VALUE_FLAGS: Readonly<Record<string, ReadonlySet<string>>> = {
  npm: new Set(['--prefix', '--workspace', '-w', '--loglevel', '--cache', '--registry', '--userconfig', '--omit', '--include', '--only', '--location', '--tag', '--os', '--cpu', '--libc', '--install-strategy', '--fetch-retries', '--fetch-timeout', '--script-shell']),
  pnpm: new Set(['--dir', '-C', '--filter', '-F', '--filter-prod', '--loglevel', '--reporter', '--store-dir', '--registry', '--network-concurrency', '--child-concurrency', '--config']),
  yarn: new Set(['--cwd', '--cache-folder', '--registry', '--network-timeout']),
  uv: new Set(['--project', '--directory', '--config-file', '--cache-dir', '--python', '-p', '--color', '--allow-insecure-host']),
  pip: new Set(['--python', '--log', '--proxy', '--cache-dir', '--index-url', '-i', '--extra-index-url', '--timeout', '--retries', '--trusted-host']),
};
/** Flags of `pip install` and `uv pip install` whose value is the next word and names no package. */
const PIP_INSTALL_FLAGS: ReadonlySet<string> = new Set([
  ...(VALUE_FLAGS.pip ?? []),
  ...['-p', '-c', '--constraint', '--override', '-t', '--target', '--prefix', '--root', '-f', '--find-links', '--index', '--default-index', '--index-strategy'],
  ...['--no-binary', '--only-binary', '--platform', '--python-platform', '--python-version', '--implementation', '--abi', '--progress-bar', '--link-mode'],
  ...['--upgrade-strategy', '-C', '--config-settings', '--report', '--src', '--resolution', '--exclude-newer', '-P', '--upgrade-package', '--reinstall-package'],
]);
/** Flags of a Python install that read a file or the project. */
const PIP_PROJECT_FLAGS = /^(?:-[re]|--(?:requirements?|editable|group|extra|all-extras)(?:=|$))/;
/** An install operand that is a path, an archive or a shell variable, so it can hold a whole project. */
const NOT_A_PACKAGE = /^(?:[.$~/]|file:|[^:@]*\/)|\.(?:whl|tar\.gz|tgz)$/;
/** The npm commands that install the lockfile. They take no package name. */
const LOCKFILE_INSTALLS = new Set(['ci', 'clean-install']);
const NODE_INSTALLS: Readonly<Record<'npm' | 'pnpm' | 'yarn', ReadonlySet<string>>> = {
  npm: new Set([...LOCKFILE_INSTALLS, 'install', 'i']),
  pnpm: new Set(['install', 'i']),
  yarn: new Set(['install']),
};
/** Python packages that are package tools: an install of these alone is no dependency install. */
const PYTHON_TOOLS = new Set(['pip', 'setuptools', 'wheel', 'uv', 'pipx', 'poetry', 'pdm', 'hatch', 'build']);

/** The simple commands of a shell script, each as its words with no quotes. A comment is no word. */
function shellCommands(script: string): string[][] {
  const commands: string[][] = [];
  let words: string[] = [];
  let word: string | undefined;
  let quote = '';
  const endWord = (): void => {
    if (word !== undefined) words.push(word);
    word = undefined;
  };
  for (let i = 0; i < script.length; i += 1) {
    const c = script.charAt(i);
    if (c === '\\' && quote !== "'") {
      i += 1;
      if (script.charAt(i) !== '\n') word = (word ?? '') + script.charAt(i);
    } else if (quote !== '') {
      if (c === quote) quote = '';
      else word = (word ?? '') + c;
    } else if (c === '"' || c === "'") {
      quote = c;
      word ??= '';
    } else if (c === '#' && word === undefined) {
      const end = script.indexOf('\n', i);
      i = (end === -1 ? script.length : end) - 1;
    } else if (SEPARATORS.has(c)) {
      endWord();
      commands.push(words);
      words = [];
    } else if (/\s/.test(c)) endWord();
    else word = (word ?? '') + c;
  }
  endWord();
  commands.push(words);
  return commands.filter((command) => command.length > 0);
}

/** The words that are no flag and no value of a flag in `valued`. */
function operands(words: readonly string[], valued: ReadonlySet<string> | undefined): string[] {
  const out: string[] = [];
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i] ?? '';
    if (valued?.has(word) === true) i += 1;
    else if (!word.startsWith('-')) out.push(word);
  }
  return out;
}

/** The words of a command from its program on, with no keyword, wrapper or variable assignment before it. */
function fromProgram(words: readonly string[]): string[] {
  let at = 0;
  let wrapper: (typeof WRAPPERS)[string] | undefined;
  let skip = 0;
  for (; at < words.length; at += 1) {
    const word = words[at] ?? '';
    // `command -v yarn` looks a program up and runs nothing.
    if (words[at - 1] === 'command' && /^-p?[vV]$/.test(word)) return [];
    if (wrapper !== undefined && word.startsWith('-')) {
      if (wrapper.values?.includes(word) === true) at += 1;
    } else if (skip > 0) skip -= 1;
    else if (Object.hasOwn(WRAPPERS, word)) {
      wrapper = WRAPPERS[word];
      skip = wrapper?.words ?? 0;
    } else if (!KEYWORDS.has(word) && !/^\w+=/.test(word)) break;
  }
  const rest = words.slice(at);
  const python = /(?:^|\/)python[\d.]*$/.test(rest[0] ?? '');
  const module = python ? rest.indexOf('-m') : -1;
  return module === -1 ? rest : rest.slice(module + 1);
}

function areNamedPackages(names: readonly string[]): boolean {
  return names.length > 0 && !names.some((name) => NOT_A_PACKAGE.test(name));
}

function isGlobal(args: readonly string[]): boolean {
  return args.some((a, i) => ['-g', '--global', '--global=true', '--location=global'].includes(a) || (a === '--location' && args[i + 1] === 'global'));
}

function nodeInstall(program: 'npm' | 'pnpm' | 'yarn', args: readonly string[]): InstallCommand | undefined {
  if (isGlobal(args) || args.some((a) => ['--version', '-v', '--help', '-h'].includes(a))) return undefined;
  const [sub, ...packages] = operands(args, VALUE_FLAGS[program]);
  // `yarn` with no subcommand installs.
  const name = sub ?? (program === 'yarn' ? 'install' : '');
  if (!NODE_INSTALLS[program].has(name)) return undefined;
  return { family: program, name: `${program} ${name}`, packagesOnly: !LOCKFILE_INSTALLS.has(name) && areNamedPackages(packages) };
}

/** The packages that a `pip install` names, or none when it reads a file or a project too. */
function namedPackages(args: readonly string[]): string[] {
  if (args.some((a) => PIP_PROJECT_FLAGS.test(a))) return [];
  const packages = operands(args, PIP_INSTALL_FLAGS);
  return areNamedPackages(packages) ? packages : [];
}

/** True for `pip` in `pip install pip`, and for each other package that is a package tool and no dependency. */
function isTool(name: string): boolean {
  return PYTHON_TOOLS.has(name.replace(/[[<>=!~@\s].*$/, '').toLowerCase());
}

function pythonInstall(program: 'uv' | 'pip', args: readonly string[]): InstallCommand | undefined {
  const [sub, second] = operands(args, VALUE_FLAGS[program]);
  if (program === 'uv' && sub === 'sync') return { family: 'python', name: 'uv sync', packagesOnly: false };
  const action = program === 'uv' && sub === 'pip' ? second : program === 'pip' ? sub : undefined;
  if (action !== 'install' && !(program === 'uv' && action === 'sync')) return undefined;
  const packages = action === 'install' ? namedPackages(args.slice(args.indexOf('install') + 1)) : [];
  if (packages.length > 0 && packages.every(isTool)) return undefined;
  return { family: 'python', name: program === 'uv' ? `uv pip ${action}` : 'pip install', packagesOnly: packages.length > 0 };
}

/** The dependency installs of one command, given as its words. `sh -c <script>` gives those of the script. */
export function commandInstalls(words: readonly string[]): InstallCommand[] {
  const [first = '', ...args] = fromProgram(words);
  const program = first.replace(/^.*\//, '').replace(/(.)@.*$/, '$1');
  if (SHELLS.has(program)) {
    const flag = args.findIndex((a) => /^-[a-z]*c$/.test(a));
    return flag === -1 ? [] : scriptInstalls(args[flag + 1] ?? '');
  }
  let found: InstallCommand | undefined;
  if (program === 'npm' || program === 'pnpm' || program === 'yarn') found = nodeInstall(program, args);
  else if (program === 'uv') found = pythonInstall('uv', args);
  else if (/^pip[\d.]*$/.test(program)) found = pythonInstall('pip', args);
  return found === undefined ? [] : [found];
}

/** The dependency installs of a shell script, in order. A global install of a tool does not count. */
export function scriptInstalls(script: string): InstallCommand[] {
  return shellCommands(script).flatMap(commandInstalls);
}
