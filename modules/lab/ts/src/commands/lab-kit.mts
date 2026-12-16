// `lw lab kit build`: the static Kit frames of one kit, for a static host such as the docs site.
import { relative, resolve } from 'node:path';
import { parseCommandArgs, UsageError } from '@launchwrighthq/kernel/args';
import { appConfigs } from '../config.mts';
import type { UiKitName } from '../services/kit-protocol.mts';
import type { KitBuildOptions, KitBuildResult } from '../ui/services/kit-build.mts';
import { type LabCommandOptions, labCtx } from './lab-context.mts';
import { themeOf } from './lab-serve.mts';

const KITS: readonly UiKitName[] = ['react', 'solid'];

/** The URL path of `--base`, with a slash at each end. Refuses a full URL, a query and a dot segment. */
export function kitBase(raw: string | undefined): string {
  const value = raw ?? '/';
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) || /[?#\\]/.test(value) || value.split('/').some((part) => part === '.' || part === '..')) {
    throw new UsageError(`--base ${value} is not a URL path; give one such as /framework/kit/react/`);
  }
  const trimmed = value.replace(/^\/+|\/+$/g, '');
  return trimmed === '' ? '/' : `/${trimmed}/`;
}

/** The build options of `lw lab kit build <args>` in the project of `opts`. */
export function kitBuildOptions(args: readonly string[], opts: LabCommandOptions): KitBuildOptions {
  const { values, positionals } = parseCommandArgs({ values: ['kit', 'base', 'out'] }, args);
  if (positionals.length > 0) throw new UsageError(`lw lab kit build takes no positional argument, not ${positionals.join(' ')}`);
  const kit = values.kit;
  if (kit === undefined) throw new UsageError('lw lab kit build needs --kit react or --kit solid');
  if (!KITS.includes(kit as UiKitName)) throw new UsageError(`--kit ${kit} is not one of ${KITS.join(', ')}`);
  const ctx = labCtx(opts);
  return {
    root: ctx.root,
    kit: kit as UiKitName,
    apps: appConfigs(ctx.cfg),
    theme: themeOf(opts.config),
    css: ctx.cfg.kit.css,
    base: kitBase(values.base),
    out: resolve(ctx.root, values.out ?? `dist/kit/${kit}`),
  };
}

async function defaultBuild(options: KitBuildOptions): Promise<KitBuildResult> {
  const { buildKit } = await import('../ui/services/kit-build.mts');
  return buildKit(options);
}

export async function runKit(args: string[], opts: LabCommandOptions): Promise<number> {
  const [action, ...rest] = args;
  if (action !== 'build') throw new UsageError(`lw lab kit takes build, not ${action ?? 'nothing'}`);
  const options = kitBuildOptions(rest, opts);
  const result = await (opts.buildKit ?? defaultBuild)(options);
  const shown = relative(options.root, result.page);
  opts.out(`wrote ${shown.startsWith('..') ? result.page : shown}`);
  opts.out(`lab kit build: the ${options.kit} kit of ${result.app} under ${options.base}`);
  return 0;
}
