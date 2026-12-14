// The creatives of a landing as one zip file: the creative files that its live page names (else
// the page in work), read from storage, stored without compression under `<size>/<file>`, or
// `<locale>/<size>/<file>` for a creative of one language. Images and video do not compress further.
import type { LandingRow } from '../schema.mts';
import type { LandingService } from './landings.mts';
import type { LandingCreative } from './templates.mts';

/** Reads one stored file, or null when storage has none. */
export type FileReader = (key: string) => Promise<Uint8Array | null>;

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = (CRC_TABLE[(c ^ b) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Little-endian fields of 2 or 4 bytes, in order. */
function record(fields: ReadonlyArray<[2 | 4, number]>): Uint8Array {
  const view = new DataView(new ArrayBuffer(fields.reduce((n, [size]) => n + size, 0)));
  let at = 0;
  for (const [size, value] of fields) {
    if (size === 4) view.setUint32(at, value, true);
    else view.setUint16(at, value, true);
    at += size;
  }
  return new Uint8Array(view.buffer);
}

/** A zip archive of the files, stored without compression. */
export function storedZip(files: ReadonlyArray<{ path: string; bytes: Uint8Array }>): Uint8Array<ArrayBuffer> {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    const name = new TextEncoder().encode(f.path);
    const crc = crc32(f.bytes);
    const local = record([[4, 0x04034b50], [2, 20], [2, 0x0800], [2, 0], [2, 0], [2, 0], [4, crc], [4, f.bytes.length], [4, f.bytes.length], [2, name.length], [2, 0]]);
    const head = record([[4, 0x02014b50], [2, 20], [2, 20], [2, 0x0800], [2, 0], [2, 0], [2, 0], [4, crc], [4, f.bytes.length], [4, f.bytes.length], [2, name.length], [2, 0], [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]]);
    parts.push(local, name, f.bytes);
    central.push(head, name);
    offset += 30 + name.length + f.bytes.length;
  }
  const centralSize = central.reduce((n, c) => n + c.length, 0);
  const end = record([[4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, centralSize], [4, offset], [2, 0]]);
  const all = [...parts, ...central, end];
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of all) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** The path of a creative in the zip. */
const pathOf = (c: LandingCreative): string => `${c.language === undefined ? '' : `${c.language}/`}${c.size}/${c.key.split('/').pop() ?? c.key}`;

/** The creatives of the live page, else of the page in work. */
export function creativesOf(service: LandingService, row: LandingRow): LandingCreative[] {
  const template = service.templateOf(row);
  const parsed = template.page.safeParse(row.livePage ?? row.page);
  return parsed.success ? template.creatives(parsed.data) : [];
}

/** The zip of the creatives of a landing and its file name, or null when it has none that storage holds. */
export async function creativesZip(service: LandingService, row: LandingRow, read: FileReader): Promise<{ name: string; bytes: Uint8Array<ArrayBuffer> } | null> {
  const files: Array<{ path: string; bytes: Uint8Array }> = [];
  for (const c of creativesOf(service, row)) {
    const bytes = await read(c.key);
    if (bytes !== null) files.push({ path: pathOf(c), bytes });
  }
  if (files.length === 0) return null;
  return { name: `landing-${row.id.slice(0, 8)}-g${row.liveGeneration ?? row.generation}-creatives.zip`, bytes: storedZip(files) };
}
