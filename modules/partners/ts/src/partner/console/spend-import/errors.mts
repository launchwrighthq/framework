// The refusals of reading a spend report. Each one names its reason, and the row of the file when
// one row is at fault, so that the upload step can say where to look.
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';

export type SpendImportReason =
  | 'bad_type'
  | 'too_large'
  | 'too_many_rows'
  | 'too_many_files'
  | 'unreadable'
  | 'malformed'
  | 'no_columns'
  | 'no_days'
  | 'no_amounts'
  | 'missing_package';

const MESSAGES: Record<SpendImportReason, string> = {
  bad_type: 'The file is not a CSV, TSV, XLSX, XLS, PNG, JPEG or WebP file.',
  too_large: 'The file is larger than 10 MiB.',
  too_many_rows: 'The report has more than 20000 rows.',
  too_many_files: 'Drop one spreadsheet, or up to 3 screenshots of one table.',
  unreadable: 'The file could not be read.',
  malformed: 'The file is not a valid table.',
  no_columns: 'The file has no header row.',
  no_days: 'No column holds days.',
  no_amounts: 'No column holds amounts.',
  missing_package: 'The console cannot read this file type.',
};

export interface SpendImportDetail {
  /** The 1-based row of the file at fault. */
  row?: number;
  /** The file name, or what went wrong in words. */
  what?: string;
  cause?: unknown;
}

/** A missing package names the install step in a sentence of its own; other details go in parentheses. */
function whatOf(reason: SpendImportReason, what: string | undefined): string {
  if (what === undefined) return '';
  return reason === 'missing_package' ? ` ${what}` : ` (${what})`;
}

export class SpendImportError extends LaunchwrightError {
  readonly reason: SpendImportReason;
  readonly row: number | undefined;

  constructor(reason: SpendImportReason, detail: SpendImportDetail = {}) {
    const where = detail.row === undefined ? '' : ` Row ${detail.row}.`;
    const what = whatOf(reason, detail.what);
    super(`partners.spend_import.${reason}`, `${MESSAGES[reason]}${where}${what}`, {
      ...(detail.cause === undefined ? {} : { cause: detail.cause }),
      context: { reason, ...(detail.row === undefined ? {} : { row: detail.row }) },
    });
    this.reason = reason;
    this.row = detail.row;
  }
}
