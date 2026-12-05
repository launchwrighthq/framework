// `lw mail preview <template> [--locale <l>] [--theme <t>] [--layouts <dir>] [--dir <dir>] [--vars <file>] [--out <file>]`
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { parseCommandArgs, UsageError } from '@launchwrighthq/kernel/args';
import { mailConfig } from '../config.mts';
import { MailRenderer } from '../services/render.mts';

export interface MailCommandOptions {
  /** The project folder. */
  cwd: string;
  out: (line: string) => void;
  err: (line: string) => void;
}

export const PREVIEW_DIR = '.lw/mail-preview';

const USAGE = [
  'usage: lw mail preview <template> [options]   write the rendered HTML of a template to a file',
  '  --locale <tag>     the locale (default en)',
  '  --theme <name>     the theme (default default)',
  '  --layouts <dir>    the layout folder of the theme',
  '  --dir <dir>        the template folder (default mail/templates)',
  '  --vars <file>      a JSON file with the variables (default: the preview.json of the template)',
  `  --out <file>       the HTML file (default ${PREVIEW_DIR}/<template>.<locale>.html)`,
];

const FLAGS = ['locale', 'theme', 'layouts', 'dir', 'vars', 'out'] as const;

type Flag = (typeof FLAGS)[number];

/** The template and the flags of `preview`. Throws the kernel `UsageError` for a wrong command line. */
function parse(args: string[]): { template: string; flags: Partial<Record<Flag, string>> } {
  const { positionals, values } = parseCommandArgs({ values: FLAGS }, args);
  const [sub, template, ...extra] = positionals;
  if (sub !== 'preview' || !template || extra.length > 0) throw new UsageError('lw mail preview takes one template name.');
  return { template, flags: values };
}

async function readVars(path: string): Promise<Record<string, unknown>> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (cause) {
    throw new LaunchwrightError('mail.preview.vars', `Cannot read ${path}.`, { cause, context: { path } });
  }
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new LaunchwrightError('mail.preview.vars', 'not an object');
    return value as Record<string, unknown>;
  } catch (cause) {
    throw new LaunchwrightError('mail.preview.vars', `${path} is not a JSON object.`, { cause, context: { path } });
  }
}

async function run(args: string[], opts: MailCommandOptions): Promise<number> {
  let parsed: ReturnType<typeof parse>;
  try {
    parsed = parse(args);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    opts.err(error.message);
    for (const line of USAGE) opts.err(line);
    return 2;
  }
  const { template, flags } = parsed;
  const locale = flags.locale ?? 'en';
  const theme = flags.theme ?? 'default';
  const layouts = flags.layouts;
  const templates = mailConfig.parse({
    templates: {
      dir: resolve(opts.cwd, flags.dir ?? 'mail/templates'),
      theme,
      layouts: layouts !== undefined ? { [theme]: resolve(opts.cwd, layouts) } : {},
      cache: false,
      overrides: false,
    },
  }).templates;
  const renderer = new MailRenderer(templates);
  const varsFile = flags.vars;
  const vars = varsFile !== undefined ? await readVars(resolve(opts.cwd, varsFile)) : await renderer.previewVars(template);
  const mail = await renderer.render(template, locale, vars);
  const target = resolve(opts.cwd, flags.out ?? join(PREVIEW_DIR, `${template}.${locale}.html`));
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, mail.html);
  opts.out(`wrote ${relative(opts.cwd, target) || target} (subject: ${mail.subject})`);
  return 0;
}

/** The command spec. The CLI registers it under its name. `run` returns the exit code. */
export const mailCommand = {
  name: 'mail',
  summary: 'Render a mail template to an HTML file for a preview',
  async run(args: string[], opts: MailCommandOptions): Promise<number> {
    try {
      return await run(args, opts);
    } catch (error) {
      if (!(error instanceof LaunchwrightError)) throw error;
      opts.err(`${error.code}: ${error.message}`);
      return 1;
    }
  },
};

export default mailCommand;
