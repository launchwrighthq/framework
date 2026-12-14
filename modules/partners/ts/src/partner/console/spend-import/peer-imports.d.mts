import type { OcrEngine } from './ocr.mts';
import type { XlsxModule } from './workbook.mts';

/** Imports `tesseract.js`. Rejects when it is not installed. */
export function importTesseract(): Promise<{ default: OcrEngine }>;

/** Imports `xlsx`. Rejects when it is not installed. */
export function importXlsx(): Promise<XlsxModule>;
