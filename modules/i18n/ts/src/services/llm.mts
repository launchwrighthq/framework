// The `llm` side of the translation run. `llm` is an optional peer: it is imported on first use, so
// a project without it can install `i18n`. The prompt `i18n/translate` ships in `ts/prompts/`; a
// project overrides it with its own `i18n/translate.prompt` in `llm.prompts.dir`.
import { CONFIG, type Container, LaunchwrightError, optionalPeer, type Token } from '@launchwrighthq/kernel';
import type { I18nConfig } from '../config.mts';
import { LOCALE_REGISTRY } from '../tokens.mts';
import { translateCatalogs, type TranslateReport, type Translator } from './translate.mts';

/** The routing task of the translation calls (`llm.tasks['i18n.translate']`). */
export const TRANSLATE_TASK = 'i18n.translate';
/** The prompt call that the translation renders. */
export const TRANSLATE_PROMPT = 'i18n/translate';
/** The prompt folder that ships with this package. `node:url` loads on first use, as `node:fs` does. */
export async function shippedPromptsDir(): Promise<string> {
  const { fileURLToPath } = await import('node:url');
  return fileURLToPath(new URL('../../prompts', import.meta.url));
}

/** A rendered prompt call, in the shape of `RenderedPrompt` of `llm`. */
export interface PeerRenderedPrompt {
  name: string;
  hash: string;
  task: string;
  messages: Array<{ role: 'system' | 'user'; content: string }>;
  schema?: Record<string, unknown>;
}

/** The part of a `PromptLibrary` of `llm` that the translation reads. */
export interface PeerPromptLibrary {
  exists(relative: string): boolean;
  load(name: string): { messages(variables: Record<string, unknown>): PeerRenderedPrompt };
}

/** The part of the `llm` service behind `LLM` that the translation calls. */
export interface PeerLlm {
  chat(task: string, ask: { prompt: PeerRenderedPrompt }, opts?: { locale?: string; jobId?: string; actor?: string; signal?: AbortSignal }): Promise<{ json?: unknown }>;
  library(): Promise<PeerPromptLibrary>;
}

/** The members of `@launchwrighthq/llm` that i18n uses. `tests/unit/services/llm.test.mts` assigns the real module. */
export interface LlmModule {
  readonly LLM: Token<PeerLlm>;
  readonly PromptLibrary: new (root: string) => PeerPromptLibrary;
}
/** A variable specifier, so a client bundle that reaches this file does not pull `llm` and its server dependencies. */
export const LLM_PACKAGE = '@launchwrighthq/llm';

/** The `llm` module. Throws `i18n.llm.missing` when it is not installed. */
export async function loadLlm(): Promise<LlmModule> {
  const mod = await optionalPeer<LlmModule>(LLM_PACKAGE, () => import(/* @vite-ignore */ LLM_PACKAGE));
  if (mod === undefined) throw new LaunchwrightError('i18n.llm.missing', 'The translation needs the llm module; run lw add llm');
  return mod;
}

/** The project prompt folder when it holds `i18n/translate.prompt`, else the folder of this package. */
export async function translationLibrary(llm: Pick<PeerLlm, 'library'>, mod: Pick<LlmModule, 'PromptLibrary'>): Promise<PeerPromptLibrary> {
  let project: PeerPromptLibrary | undefined;
  try {
    project = await llm.library();
  } catch (error) {
    // No `llm.prompts.dir` is a normal setup: the shipped prompt serves.
    if ((error as { code?: string }).code !== 'llm.prompts.missing') throw error;
  }
  if (project?.exists(`${TRANSLATE_PROMPT}.prompt`)) return project;
  return new mod.PromptLibrary(await shippedPromptsDir());
}

/**
 * A translator over the llm service: one `i18n.translate` chat call per batch, with the rendered
 * prompt and its answer schema. The call passes the target locale, so an `llm.overrides` entry with
 * `when.locale` routes one language to its own chain. `actor` and `jobId` reach the ledger rows.
 */
export function llmTranslator(llm: Pick<PeerLlm, 'chat'>, library: PeerPromptLibrary, opts: { jobId?: string; actor?: string; signal?: AbortSignal } = {}): Translator {
  const call = library.load(TRANSLATE_PROMPT);
  return async ({ sourceLocale, locale, language, entries }) => {
    const messages = JSON.stringify(Object.fromEntries(entries.map((e) => [e.key, e.source])), null, 2);
    const prompt = call.messages({ source_locale: sourceLocale, locale, language, messages });
    const result = await llm.chat(prompt.task, { prompt }, { locale, ...opts });
    const answer = result.json as { translations?: unknown } | undefined;
    if (!Array.isArray(answer?.translations)) {
      throw new LaunchwrightError('i18n.translate.answer', `The ${TRANSLATE_TASK} answer for ${locale} has no translations list`, { context: { locale } });
    }
    return answer.translations.filter((t): t is { key: string; text: string } => typeof t?.key === 'string' && typeof t?.text === 'string');
  };
}

export interface ProjectTranslateOptions {
  /** The target locales. All of `i18n.locales` when not set; then the run may move the manifest. */
  locales?: string[];
  dryRun?: boolean;
  /** The folder that a relative `i18n.messagesDir` resolves against. Default: the process folder. */
  cwd?: string;
  jobId?: string;
  actor?: string;
  signal?: AbortSignal;
}

/**
 * Runs the translation of a booted app: the catalogs of `i18n.messagesDir`, the locales of
 * `i18n.locales`, the `LLM` service of the container. Throws `i18n.translate.locale` for a target
 * that is not in `i18n.locales`.
 */
export async function translateProject(c: Pick<Container, 'get'>, opts: ProjectTranslateOptions = {}): Promise<TranslateReport> {
  const cfg = c.get(CONFIG).section<I18nConfig>('i18n');
  const sourceLocale = cfg.sourceLocale ?? cfg.defaultLocale ?? (cfg.locales[0] as string);
  for (const locale of opts.locales ?? []) {
    if (!cfg.locales.includes(locale)) {
      throw new LaunchwrightError('i18n.translate.locale', `${locale} is not one of i18n.locales (${cfg.locales.join(', ')})`, { context: { locale } });
    }
  }
  const mod = await loadLlm();
  const llm = c.get(mod.LLM);
  const library = await translationLibrary(llm, mod);
  const registry = c.get(LOCALE_REGISTRY);
  const { isAbsolute, join } = await import('node:path');
  return translateCatalogs({
    dir: isAbsolute(cfg.messagesDir) ? cfg.messagesDir : join(opts.cwd ?? process.cwd(), cfg.messagesDir),
    sourceLocale,
    locales: opts.locales ?? cfg.locales,
    translate: llmTranslator(llm, library, {
      ...(opts.jobId ? { jobId: opts.jobId } : {}),
      ...(opts.actor ? { actor: opts.actor } : {}),
      ...(opts.signal ? { signal: opts.signal } : {}),
    }),
    languageOf: (locale) => registry.describe(locale)?.name,
    ...(opts.dryRun ? { dryRun: true } : {}),
    batch: cfg.translateBatch,
    updateManifest: opts.locales === undefined,
  });
}
