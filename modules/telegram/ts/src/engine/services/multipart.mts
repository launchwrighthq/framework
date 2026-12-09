// The multipart/form-data body of a Bot API call, built as bytes. The platform `FormData` encoder
// writes CR LF for each LF of a text field, so the client writes the body itself.
import { randomBytes } from 'node:crypto';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { InputFile } from './types.mts';

/** One part: a text value, or a file. */
export type MultipartPart = readonly [name: string, value: string | InputFile];

export interface MultipartBody {
  readonly body: Uint8Array<ArrayBuffer>;
  /** `multipart/form-data` with the boundary of this body. */
  readonly contentType: string;
}

/** How many boundaries `encodeMultipart` tries before it gives up. */
const BOUNDARY_ATTEMPTS = 4;
const CRLF = '\r\n';
const encoder = new TextEncoder();

function randomBoundary(): string {
  return `----lw${randomBytes(16).toString('hex')}`;
}

/** A part name or a file name inside a quoted header parameter: `"`, CR and LF are percent-encoded. */
function quoted(value: string): string {
  return value.replace(/"/g, '%22').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

function invalid(name: string, reason: string): never {
  throw new LaunchwrightError('telegram.api.multipart', `The multipart part "${quoted(name)}" ${reason}.`, { context: { part: name } });
}

/** The header block and the content of one part. */
function partBytes([name, value]: MultipartPart): { head: Uint8Array; content: Uint8Array } {
  if (typeof value === 'string') {
    return { head: encoder.encode(`Content-Disposition: form-data; name="${quoted(name)}"${CRLF}${CRLF}`), content: encoder.encode(value) };
  }
  if (/[\r\n\0]/.test(value.contentType)) invalid(name, 'has a content type with a line break');
  const disposition = `Content-Disposition: form-data; name="${quoted(name)}"; filename="${quoted(value.filename)}"`;
  return { head: encoder.encode(`${disposition}${CRLF}Content-Type: ${value.contentType}${CRLF}${CRLF}`), content: value.bytes };
}

function holds(bytes: Uint8Array, needle: Buffer): boolean {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).includes(needle);
}

function concat(chunks: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.byteLength, 0));
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return out;
}

/**
 * Encodes `parts` as one multipart/form-data body. A text part holds the UTF-8 bytes of its value
 * with no change, and a file part holds its bytes. `nextBoundary` gives a new boundary per call.
 * A boundary that a part holds is dropped for the next one. Throws `telegram.api.multipart` when
 * no boundary is free after 4 tries, or when a content type holds a line break.
 */
export function encodeMultipart(parts: readonly MultipartPart[], nextBoundary: () => string = randomBoundary): MultipartBody {
  const encoded = parts.map(partBytes);
  for (let attempt = 0; attempt < BOUNDARY_ATTEMPTS; attempt += 1) {
    const boundary = nextBoundary();
    const needle = Buffer.from(boundary, 'utf8');
    if (encoded.some((p) => holds(p.head, needle) || holds(p.content, needle))) continue;
    const open = encoder.encode(`--${boundary}${CRLF}`);
    const end = encoder.encode(CRLF);
    const chunks = encoded.flatMap((p) => [open, p.head, p.content, end]);
    chunks.push(encoder.encode(`--${boundary}--${CRLF}`));
    return { body: concat(chunks), contentType: `multipart/form-data; boundary=${boundary}` };
  }
  throw new LaunchwrightError('telegram.api.multipart', `No multipart boundary is free of the part bytes after ${BOUNDARY_ATTEMPTS} tries.`);
}
