// `lw secrets reseal`: open each foreign value of a column with its legacy reader and seal it
// again with SealedBox under the AAD of its row. No step prints or logs a value.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { isForeignSealed, type LegacyBox } from './legacy-box.mts';
import type { SealedBox } from './sealed-box.mts';

/** How the plain bytes of a legacy value become the text that SealedBox seals. */
export const PLAIN_ENCODINGS = ['utf8', 'base32', 'hex', 'base64'] as const;
export type PlainEncoding = (typeof PLAIN_ENCODINGS)[number];

/** One row of the column: its id and its stored value. */
export interface ResealRow {
  id: string;
  value: string | null;
}

/** Where the rows live. The command gives a SQL target; a test gives an array. */
export interface ResealTarget {
  read(): Promise<ResealRow[]>;
  /** Writes `to` when the row still holds `from`. False when another writer changed the row. */
  write(id: string, from: string, to: string): Promise<boolean>;
}

export interface ResealOptions {
  /** The reader of the foreign values. Without it, a foreign value fails its row with `secrets.sealed.foreign`. */
  legacy?: LegacyBox | undefined;
  box: SealedBox;
  /** The AAD of a row, for example `integrations.api_token:<id>`. */
  aad: (id: string) => string;
  plain?: PlainEncoding;
  dryRun?: boolean;
}

export interface ResealReport {
  /** The ids of the rows sealed again (or that would be, with `dryRun`). */
  resealed: string[];
  /** Rows that SealedBox opens already under their AAD, with the current key id. */
  current: number;
  /** Rows with no value. */
  empty: number;
  /** Rows that failed, with the error code only. */
  failed: Array<{ id: string; code: string }>;
}

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** RFC 4648 base32, upper case, no padding: the form of a TOTP secret. */
export function base32(bytes: Uint8Array): string {
  let out = '';
  let bits = 0;
  let value = 0;
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

/** The text of the plain bytes in `encoding`. */
export function plainText(bytes: Buffer, encoding: PlainEncoding): string {
  if (encoding === 'base32') return base32(bytes);
  return bytes.toString(encoding);
}

/** An AAD template with `{id}`, for example `integrations.api_token:{id}`. A template without `{id}` throws. */
export function aadTemplate(template: string): (id: string) => string {
  if (!template.includes('{id}')) {
    throw new LaunchwrightError(
      'secrets.reseal.aad',
      `the AAD template must hold {id}, so each row gets its own AAD: ${template}; for values sealed with one fixed AAD, pass --aad-fixed`,
    );
  }
  return (id) => template.replaceAll('{id}', id);
}

/**
 * Seals each foreign value of the target again, and each value with an older key id. A row that
 * SealedBox opens under its AAD with the current key id counts as `current` and stays. A row that
 * opens with neither box fails with its error code, and the others go on.
 * Each new value is opened once before the write, so a write never stores a value that does not open.
 */
export async function reseal(target: ResealTarget, opts: ResealOptions): Promise<ResealReport> {
  const report: ResealReport = { resealed: [], current: 0, empty: 0, failed: [] };
  for (const row of await target.read()) {
    if (row.value === null || row.value === '') {
      report.empty += 1;
      continue;
    }
    const aad = opts.aad(row.id);
    let sealed: string | undefined;
    try {
      sealed = sealAgain(row.value, aad, opts);
    } catch (error) {
      // A LaunchwrightError of the sealed box or a legacy reader fails this row only.
      if (!(error instanceof LaunchwrightError)) throw error;
      report.failed.push({ id: row.id, code: error.code });
      continue;
    }
    if (sealed === undefined) {
      report.current += 1;
      continue;
    }
    if (!opts.dryRun && !(await target.write(row.id, row.value, sealed))) {
      report.failed.push({ id: row.id, code: 'secrets.reseal.changed' });
      continue;
    }
    report.resealed.push(row.id);
  }
  return report;
}

/**
 * The new value of a row, or undefined for a value that SealedBox opens with the current key id.
 * A framework value with an older key id is opened and sealed again with the current key.
 */
function sealAgain(value: string, aad: string, opts: ResealOptions): string | undefined {
  if (!isForeignSealed(value) || opts.legacy === undefined) {
    const plain = opts.box.open(value, aad);
    return opts.box.isCurrent(value) ? undefined : sealChecked(plain, aad, opts.box);
  }
  return sealChecked(plainText(opts.legacy.open(value), opts.plain ?? 'utf8'), aad, opts.box);
}

function sealChecked(plain: string, aad: string, box: SealedBox): string {
  const sealed = box.seal(plain, aad);
  box.open(sealed, aad);
  return sealed;
}
