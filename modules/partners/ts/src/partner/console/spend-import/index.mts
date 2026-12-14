// The spend import of the partner console: browser-safe readers of the exports of six ad networks,
// the column mapping, the review and the wire shapes of the spend preview. `ocr-assets.mts` is
// the Node side for the build, and this file does not load it.
export { acceptFiles, formatOf, IMPORT_ACCEPT, IMPORT_MAX_BYTES, IMPORT_MAX_IMAGES, type ImportFile } from './accept.mts';
export { amountOf, minorOf, nanoOf, parseAmount, sumAmounts } from './amount.mts';
export { analyzeTable, defaultSelection, LOW_CONFIDENCE, normaliseName, rowsAreAds, selectionInFile, spendMark, sumDays, sumNames } from './analyze.mts';
export { autoMapping, contentMapping, detectNetwork, headerKey, MAX_ROWS, SPEND_FIELDS, toReportTable, withField } from './columns.mts';
export { CRYPTO_CODES, CURRENCY_CODES, FIAT_CODES } from './currencies.mts';
export { detectCurrency, headerCurrency } from './currency.mts';
export { parseDay } from './days.mts';
export { SpendImportError, type SpendImportReason } from './errors.mts';
export { type ImportStorage, recallMapping, recallSelection, rememberMapping, rememberSelection } from './mapping-memory.mts';
export { OCR_LANGUAGES, type OcrAssets, type OcrOptions, readScreenshots } from './ocr.mts';
export {
  type DayContext,
  type DigitsOf,
  evenResult,
  type ImportDay,
  importDays,
  importResult,
  rateDayOf,
  shareOf,
  type SpendEntryInput,
  type SpendImportResult,
  type SpendPreview,
  type SpendPreviewDay,
  type SpendPreviewInput,
  spendPreviewInput,
} from './preview.mts';
export { type ReadOptions, readReport } from './read-report.mts';
export { DEFAULT_CURRENCY, type ImportReading, type ImportRow, localState, overallPercent, readSelection, type SpendDayState, type SpendImportTarget, stagesOf } from './review.mts';
export type * from './types.mts';
export { REPORT_NETWORKS } from './types.mts';
