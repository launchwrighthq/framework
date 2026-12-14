// `lw add app <name> --template <template>`: an app from a folder of `templates/` of the catalogue,
// with its config entry, its config sections, its env.toml in `env.files` and its deploy target.
import { readFile, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { addConfigApp, appEntryText } from '../config-apps.mts';
import { addConfigImports, configModules, insertEntry, rootObject } from '../config-edit.mts';
import { rootEntry } from '../config-literal.mts';
import { isDir } from '../files.mts';
import { updateEnvExample } from '../generate.mts';
import { PROJECT_MARKER } from '../project.mts';
import { CliError } from '../registry.mts';
import { copyTree, projectVersion } from '../scaffold.mts';
import { addNpmWorkspace, appPath, presentDefaultApps } from './add-app.mts';
import { addAppTarget } from './deploy-target-add.mts';
import { addEnvFile, envFilesOf } from './env-files-edit.mts';

/** What a template adds to the project config besides the app entry. */
interface AppTemplate {
  /** The modules of the app: the project must list each one. */
  modules: string[];
  /** Top-level config sections that the template writes when the config has none, with their imports. */
  sections: Record<string, { text: string; imports: string[] }>;
}

/** The app templates. Each one is a folder `templates/<name>/` of the catalogue root. */
export const APP_TEMPLATES: Record<string, AppTemplate> = {
  status: {
    modules: ['db', 'queue', 'secrets', 'http', 'telegram', 'observe', 'ops'],
    sections: {
      opsStatus: { text: 'statusAppConfig(process.env)', imports: ["import { statusAppConfig } from '@launchwrighthq/ops';"] },
    },
  },
};

export interface TemplateAppOptions {
  name: string;
  template: string;
  path?: string | undefined;
  /** The project name: the prefix of the package name of the app. */
  project: string;
  /** The catalogue root: the folder that holds `templates/`. */
  catalogueRoot: string;
  out: (line: string) => void;
}

/** The config text with the app entry, the missing sections of the template, and its env.toml in `env.files`. */
function templateConfig(text: string, opts: TemplateAppOptions, template: AppTemplate, path: string, defaults: string[]): string {
  let out = addConfigApp(text, opts.name, appEntryText({ runtime: 'node', path, modules: template.modules }), defaults);
  for (const [key, section] of Object.entries(template.sections)) {
    if (rootEntry(out, key) !== undefined) continue;
    out = addConfigImports(insertEntry(out, rootObject(out), key, section.text), section.imports);
  }
  return addEnvFile(out, `${path}/env.toml`);
}

/**
 * Writes the app folder from the template, the config entry with the template modules, the
 * template sections, `<path>/env.toml` in `env.files`, the workspace entry and a deploy target.
 * Throws CliError for an unknown template, or a module of the template that the project lacks.
 */
export async function addTemplateApp(root: string, opts: TemplateAppOptions): Promise<void> {
  const template = APP_TEMPLATES[opts.template];
  if (template === undefined) throw new CliError(`no app template ${opts.template}; templates: ${Object.keys(APP_TEMPLATES).join(', ')}`);
  const from = join(opts.catalogueRoot, 'templates', opts.template);
  if (!(await isDir(from))) throw new CliError(`the catalogue has no folder templates/${opts.template}; reinstall @launchwrighthq/cli`, { exitCode: 1 });
  const path = appPath(opts.name, opts.path);
  const configFile = join(root, PROJECT_MARKER);
  const text = await readFile(configFile, 'utf8');
  const missing = template.modules.filter((m) => !configModules(text).includes(m));
  if (missing.length > 0) throw new CliError(`the ${opts.template} template needs the modules ${missing.join(', ')}; run ${missing.map((m) => `lw add ${m}`).join(', ')} first`);
  if (await isDir(join(root, path))) throw new CliError(`${path} exists; pick another --path`);
  const next = templateConfig(text, opts, template, path, await presentDefaultApps(root));
  const values = { __NAME__: opts.project, __APP__: opts.name, __VERSION__: projectVersion(root), __ROOT__: relative(join(root, path), root) || '.' };
  for (const s of await copyTree(from, join(root, path), values)) opts.out(`wrote    ${path}/${s.file}`);
  await writeFile(configFile, next);
  opts.out(`added    apps.${opts.name} (template ${opts.template}) to ${PROJECT_MARKER}, and ${path}/env.toml to env.files`);
  await updateEnvExample(root, opts.out, envFilesOf(next));
  await addNpmWorkspace(root, path, opts.out);
  await addAppTarget(root, opts.name, opts.out);
  opts.out(`next     lw apps contract, then set the keys of ${path}/env.toml in the env file of each environment with lw env set`);
}
