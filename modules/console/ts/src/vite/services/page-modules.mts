// The modules that a console build has pages for. Each module page is a call such as
// `modulePage('webhooks', webhooksFacts, () => import('./webhooks.page.tsx'))`. The build puts null
// in place of the import when the project does not enable the module, so no chunk of the page exists.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { moduleSections, projectRoot } from '@launchwrighthq/kernel';
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel/errors';
import { parseSync, runnerImport } from 'vite';
import { walkNodes } from './page-facts.mts';

/** The call that `disabledPages` reads. */
const CALL = 'modulePage';
const CONFIG_FILE = 'launchwright.config.ts';

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const keysOf = (value: unknown): string[] => (isRecord(value) ? Object.keys(value) : []);

/**
 * The modules that a project config enables: the keys of `modules`, each top-level module section,
 * the sections of each environment, and `console.modules`. `console` is always one of them.
 */
export function enabledModules(config: Record<string, unknown>): ReadonlySet<string> {
  const sections = moduleSections(config);
  const more = isRecord(sections.console) && Array.isArray(sections.console.modules) ? sections.console.modules.map(String) : [];
  const environments = isRecord(config.environments) ? Object.values(config.environments).flatMap(keysOf) : [];
  return new Set(['console', ...Object.keys(sections), ...environments, ...more]);
}

/**
 * The enabled modules of the project that holds `appRoot`, from its `launchwright.config.ts`. Null
 * when no folder above holds that file. Throws `console.pages.config` when the file does not load.
 */
export async function projectModules(appRoot: string): Promise<ReadonlySet<string> | null> {
  const file = join(projectRoot(appRoot), CONFIG_FILE);
  if (!existsSync(file)) return null;
  let config: unknown;
  try {
    config = (await runnerImport<{ default?: unknown }>(file, { configFile: false, logLevel: 'silent' })).module.default;
  } catch (cause) {
    throw new LaunchwrightError(
      'console.pages.config',
      `The console build reads the enabled modules from ${file}, and the file does not load: ${messageOf(cause)} Fix the config, or give the "modules" option of pageDiscovery().`,
      { cause, context: { file } },
    );
  }
  if (!isRecord(config)) throw new LaunchwrightError('console.pages.config', `${file} has no default export with the project config.`, { context: { file } });
  return enabledModules(config);
}

/** The JavaScript `code` with null in place of the import of each page whose module is not in `enabled`, or null when nothing changes. */
export function disabledPages(code: string, file: string, enabled: ReadonlySet<string>): string | null {
  if (!code.includes(`${CALL}(`)) return null;
  const cuts: Array<{ start: number; end: number }> = [];
  walkNodes(parseSync(file, code, { lang: 'js', sourceType: 'module' }).program, (node) => {
    if (node.type !== 'CallExpression' || node.callee.type !== 'Identifier' || node.callee.name !== CALL) return;
    const [module, , load] = node.arguments;
    if (module?.type !== 'Literal' || typeof module.value !== 'string' || load === undefined || enabled.has(module.value)) return;
    cuts.push({ start: load.start, end: load.end });
  });
  if (cuts.length === 0) return null;
  return cuts.sort((a, b) => b.start - a.start).reduce((out, cut) => `${out.slice(0, cut.start)}null${out.slice(cut.end)}`, code);
}
