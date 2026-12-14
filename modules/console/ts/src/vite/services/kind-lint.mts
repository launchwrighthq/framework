// The ESLint rule `console-kinds/imports`: a file in the page folders of a console kind may not
// import a page outside those folders. Operator pages may import kind pages. The rule reads the
// same allow list as the kind guard of `vite build`, so the lint and the build cannot drift.
import { dirname, resolve } from 'node:path';
import { type KindFolders, inFolders, KINDS_FILE, PAGE_SUFFIX, readKindFolders } from './kinds.mts';

/** The options of the rule. Default: `console-kinds.json` of the ESLint working folder. */
export interface KindImportsOptions {
  /** The console app folder that the `./` entries of the allow list start from. Default: the ESLint working folder. */
  root?: string;
  /** The allow list file, relative to `root`. Default `console-kinds.json`. */
  file?: string;
  /** The allow list itself, in place of the file. */
  folders?: KindFolders;
}

/** The node fields that the rule reads: the `source` of an import or an export. */
interface SourceNode {
  type: string;
  source?: { type: string; value?: unknown } | null;
}

/** The part of the ESLint rule context that the rule uses, so the console needs no `eslint` dependency. */
export interface KindLintContext {
  readonly filename: string;
  readonly cwd: string;
  readonly options: readonly unknown[];
  report(problem: { node: unknown; messageId: string; data: Record<string, string> }): void;
}

/** True for a module path of a page file: `x.page.tsx`, or `x.page` with the extension left out. */
const isPage = (path: string): boolean => path.endsWith(PAGE_SUFFIX) || path.endsWith('.page');

/** The kinds whose page folders hold `file`. */
function kindsOf(file: string, root: string, folders: KindFolders): string[] {
  return Object.entries(folders).flatMap(([kind, list]) => (inFolders(file, root, list) ? [kind] : []));
}

function create(context: KindLintContext): Record<string, (node: SourceNode) => void> {
  const opts = (context.options[0] ?? {}) as KindImportsOptions;
  const root = opts.root ?? context.cwd;
  const folders = opts.folders ?? readKindFolders(root, opts.file ?? KINDS_FILE);
  const kinds = kindsOf(context.filename, root, folders);
  if (kinds.length === 0) return {};
  const check = (node: SourceNode): void => {
    const source = node.source;
    if (source?.type !== 'Literal' || typeof source.value !== 'string' || !source.value.startsWith('.')) return;
    const target = resolve(dirname(context.filename), source.value);
    if (!isPage(target)) return;
    const allowed = kinds.some((kind) => inFolders(target, root, folders[kind] ?? []));
    if (!allowed) context.report({ node, messageId: 'foreign', data: { kind: kinds.join(', '), source: source.value } });
  };
  return { ImportDeclaration: check, ExportNamedDeclaration: check, ExportAllDeclaration: check, ImportExpression: check };
}

/** The rule. Register it under a plugin, for example `console-kinds`. */
export const kindImportsRule = {
  meta: {
    type: 'problem' as const,
    docs: { description: 'A page of a console kind imports only pages of its own kind.' },
    schema: [
      {
        type: 'object',
        properties: { root: { type: 'string' }, file: { type: 'string' }, folders: { type: 'object' } },
        additionalProperties: false,
      },
    ],
    messages: {
      foreign: 'A {{kind}} console page imports {{source}}, a page of another console kind. Move the shared part out of the page, or into the {{kind}} page folders.',
    },
  },
  create,
};

/**
 * The ESLint plugin of the console kinds:
 * `{ plugins: { 'console-kinds': consoleKindsPlugin }, rules: { 'console-kinds/imports': 'error' } }`.
 */
export const consoleKindsPlugin = {
  meta: { name: 'console-kinds' },
  rules: { imports: kindImportsRule },
};
