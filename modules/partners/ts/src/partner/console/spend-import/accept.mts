// The files that the upload step takes: one spreadsheet, or up to three screenshots of one table.
import { SpendImportError } from './errors.mts';

export const IMPORT_MAX_BYTES = 10 * 1024 * 1024;
export const IMPORT_MAX_IMAGES = 3;

export type FileFormat = 'csv' | 'excel' | 'image';

/** The part of a browser `File` that the import reads. */
export interface ImportFile {
  name: string;
  size: number;
  type: string;
  arrayBuffer(): Promise<ArrayBuffer>;
}

const EXTENSIONS: Record<string, FileFormat> = {
  csv: 'csv',
  tsv: 'csv',
  txt: 'csv',
  xlsx: 'excel',
  xls: 'excel',
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  webp: 'image',
};

/** A clipboard paste can arrive with no file name, so its type is all there is. */
const PASTED_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

/** The `accept` attribute of the file input. */
export const IMPORT_ACCEPT = Object.keys(EXTENSIONS)
  .map((ext) => `.${ext}`)
  .join(',');

export function formatOf(file: ImportFile): FileFormat | null {
  const dot = file.name.lastIndexOf('.');
  if (dot < 0) return PASTED_IMAGE_TYPES.has(file.type) ? 'image' : null;
  return EXTENSIONS[file.name.slice(dot + 1).toLowerCase()] ?? null;
}

export type AcceptedFiles<F extends ImportFile> = { kind: 'sheet'; file: F; format: 'csv' | 'excel' } | { kind: 'images'; files: F[] };

export function acceptFiles<F extends ImportFile>(files: readonly F[]): AcceptedFiles<F> {
  if (files.length === 0) throw new SpendImportError('bad_type');
  const formats = files.map((file) => {
    const format = formatOf(file);
    if (format === null) throw new SpendImportError('bad_type', { what: file.name });
    if (file.size > IMPORT_MAX_BYTES) throw new SpendImportError('too_large', { what: file.name });
    return format;
  });
  const images = files.filter((_, i) => formats[i] === 'image');
  if (images.length === files.length) {
    if (images.length > IMPORT_MAX_IMAGES) throw new SpendImportError('too_many_files');
    return { kind: 'images', files: images };
  }
  const [file] = files;
  const [format] = formats;
  if (files.length > 1 || file === undefined || format === undefined || format === 'image') throw new SpendImportError('too_many_files');
  return { kind: 'sheet', file, format };
}
