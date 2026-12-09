// @launchwrighthq/i18n/server: the part of the i18n module that runs in the server process or in a
// command. It reads and writes catalog files and loads the LLM module, so a browser file never
// imports it.
export { type TranslatePayload, translateJob, translatePayload } from '../jobs/translate.job.mts';
export { i18nProvider } from '../provider.mts';
export { fileLoader, readCatalogs, readManifest, writeCatalog, writeManifest } from './files.mts';
export { llmTranslator, loadLlm, type ProjectTranslateOptions, shippedPromptsDir, TRANSLATE_PROMPT, TRANSLATE_TASK, translateProject, translationLibrary } from './llm.mts';
export {
  placeholdersOf,
  translateCatalogs,
  type TranslateEntry,
  translationError,
  type TranslateOptions,
  type TranslateReport,
  type TranslateRequest,
  translationWork,
  type Translator,
} from './translate.mts';
