export { type BuildConfig, buildConfig, DEFAULT_API_PATTERN, DEFAULT_PAYLOAD_KB, type ExampleConfig, exampleConfig } from './config.mts';
export { adapterModule, type ExampleAdapter, exampleAdapter, loadExampleAdapter, registerExampleAdapter } from './services/examples/adapter.mts';
export { buildExample, type BuildExampleOptions, defaultExampleOut } from './services/examples/build-example.mts';
export { exampleCommand, type ExampleCommandOptions, type ExampleParts } from './commands/example.command.mts';
export { launchChromium, type LaunchChromiumOptions, loadFixtureNamer, NEXT_PAGE_SELECTOR } from './services/examples/chromium.mts';
export { newestDate, shiftDates } from './services/examples/dates.mts';
export { defaultFixturesDir, type ExampleEntry, exampleEntries, exampleEntry } from './services/examples/entries.mts';
export { type ApiCapture, diffFixtures, fixtureFiles, type FixtureNamer, sortedQuery, writeFixtures } from './services/examples/fixtures.mts';
export { failedCalls, type RecordedExample, type RecordedVisit, recordExample, type RecorderBrowser, type RecorderPage, type RecordOptions, type SeenResponse } from './services/examples/recorder.mts';
export { type CallChange, callKey, callShapes, type FixtureCall, type JsonShape, maskValue, mergeShapes, renderShape, shapeChanges, shapeOf, VALUE_MARKS } from './services/examples/shapes.mts';
export { type ExampleServer, startExampleServer, type StartServerOptions } from './services/examples/server.mts';
export { buildProvider } from './provider.mts';
export { appConfig, appConfigFile, type AppConfigOptions, type WebAppTarget } from './services/app-config.mts';
export { BROWSER_FLOOR, browserFloor } from './services/browser-floor.mts';
export { type BuildOutput, type BuildReport, type BuildTarget, buildWebApp, type BuildWebAppOptions } from './services/build-app.mts';
export { buildStamp, type BuildStampOptions, resolveBuildStamp, stampDefines } from './services/build-stamp.mts';
export {
  CLIENT_ENTRIES_PLUGIN,
  CLIENT_ENTRY_MODULE,
  CLIENT_ENTRY_URL,
  clientEntries,
  type ClientEntriesApi,
  type ClientEntriesOptions,
  DOCUMENT_TEMPLATE,
  findPageFiles,
  MINI_APP_TARGET,
  miniAppTarget,
  PAGE_SUFFIX,
  pageName,
  PAGES_MODULE,
  ROUTES_MODULE,
  SERVER_ENTRY_MODULE,
} from './services/client-entries.mts';
export { createDevSsr, type DevSsr, type DevSsrOptions, type NextFunction, type ServerEntry } from './services/dev-ssr.mts';
export { frameworkExternal, frameworkImportPaths, frameworkSpecifiers, isFrameworkSource, relativeImport } from './services/framework-externals.mts';
export { budgetPages, type BudgetPagesOptions, type PageBudget, pageDocument } from './services/page-budget.mts';
export { PARTYTOWN_DIR, partytownLib, partytownTargets } from './services/partytown.mts';
export { uiOfApp } from './services/ui-library.mts';
export {
  assetPath,
  type Compression,
  DEFAULT_BUDGET,
  documentBudget,
  type DocumentBudgetOptions,
  type DocumentMeasure,
  type DocumentTags,
  measureDocument,
  overBudget,
  readDocumentTags,
} from './services/document-budget.mts';
export {
  hiddenSourcemaps,
  type HiddenSourcemapsOptions,
  type SourceMapFile,
  type SourceMapUploadContext,
} from './services/hidden-sourcemaps.mts';
export {
  DEFAULT_MARKERS,
  minifyHtml,
  type MinifyHtmlOptions,
  minifyScript,
  squeezeHtml,
  type SqueezeOptions,
  stripSvgComments,
} from './services/minify-html.mts';
export {
  type ClientPresetOptions,
  type ConsolePresetOptions,
  consolePreset,
  DEFAULT_CHUNK_GROUPS,
  type EntriesOptions,
  type MiniAppPresetOptions,
  miniAppPreset,
  SERVER_TARGET,
  type SsrPresetOptions,
  ssrPreset,
  type UiLibrary,
  type WebPresetOptions,
  webPreset,
} from './services/presets.mts';
