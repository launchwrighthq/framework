// Streaming hashes: one pass gives the SHA-256, the MD5 (a plain S3 ETag) and the size.
import { createHash, type Hash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { LaunchwrightError } from '@launchwrighthq/kernel';

export interface Digest {
  sha256: string;
  md5: string;
  size: number;
}

/** Hashes the chunks that pass through `update`. */
export class Hasher {
  private readonly sha = createHash('sha256');
  private readonly md5: Hash = createHash('md5');
  private size = 0;

  update(chunk: Uint8Array): void {
    this.sha.update(chunk);
    this.md5.update(chunk);
    this.size += chunk.byteLength;
  }

  result(): Digest {
    return { sha256: this.sha.digest('hex'), md5: this.md5.digest('hex'), size: this.size };
  }
}

/** The digest of a file, read as a stream. A failed read throws `assets.read`. */
export async function fileDigest(path: string): Promise<Digest> {
  const hasher = new Hasher();
  try {
    for await (const chunk of createReadStream(path)) hasher.update(chunk as Buffer);
  } catch (cause) {
    throw new LaunchwrightError('assets.read', `cannot read ${path}`, { cause, context: { path } });
  }
  return hasher.result();
}

/** The digest of UTF-8 text, such as the target of a symlink. */
export function textDigest(text: string): Digest {
  const hasher = new Hasher();
  hasher.update(Buffer.from(text, 'utf8'));
  return hasher.result();
}
