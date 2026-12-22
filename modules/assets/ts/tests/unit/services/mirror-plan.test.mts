import { describe, expect, it } from 'vitest';
import { actionOf, classify, remoteFacts } from '../../../src/services/mirror-plan.mts';

const A = { sha256: 'a'.repeat(64), md5: '1'.repeat(32), size: 3 };
const B = { sha256: 'b'.repeat(64), md5: '2'.repeat(32), size: 4 };
const C = { sha256: 'c'.repeat(64), md5: '3'.repeat(32), size: 5 };
/** A store that keeps user metadata, and a bunny store, which lists the SHA-256 as its etag. */
const PLAIN = { listsSha256: false };
const BUNNY = { listsSha256: true };
/** A store object without its sha256 metadata: only the version tells a change. */
const remote = (version: string): { key: string; size: number; version: string } => ({ key: 'lab/x/runs/a.json', size: 3, version });

// One row per case of the mirror table: the local digest, the store facts, the sync record, then
// what push and pull do.
const TABLE = [
  { case: 'only local', local: A, remote: undefined, record: undefined, push: 'upload', pull: 'none' },
  { case: 'only in the store', local: undefined, remote: remote('v1'), record: undefined, push: 'keep', pull: 'download' },
  { case: 'both, same bytes', local: A, remote: { ...remote('v1'), sha256: A.sha256 }, record: undefined, push: 'none', pull: 'none' },
  { case: 'local changed since the last sync, store unchanged', local: B, remote: remote('v1'), record: { sha256: A.sha256, version: 'v1' }, push: 'upload', pull: 'conflict' },
  { case: 'store changed since the last sync, local unchanged', local: A, remote: remote('v2'), record: { sha256: A.sha256, version: 'v1' }, push: 'conflict', pull: 'download' },
  { case: 'both changed', local: B, remote: remote('v2'), record: { sha256: A.sha256, version: 'v1' }, push: 'conflict', pull: 'conflict' },
] as const;

describe('actionOf', () => {
  it.each(TABLE)('gives push and pull of the case $case', (row) => {
    const status = classify(row.local, row.remote, row.record);
    expect([actionOf('push', status, { force: false }).action, actionOf('pull', status, { force: false }).action]).toEqual([row.push, row.pull]);
  });

  it('refuses both ways when no sync record exists and the bytes differ', () => {
    const status = classify(A, { ...remote('v1'), sha256: C.sha256 }, undefined);
    expect([actionOf('push', status, { force: false }).action, actionOf('pull', status, { force: false }).action]).toEqual(['conflict', 'conflict']);
  });

  it('turns each refused case into its transfer with force and marks it an overwrite', () => {
    const status = classify(B, remote('v2'), { sha256: A.sha256, version: 'v1' });
    expect(actionOf('push', status, { force: true })).toEqual({ action: 'upload', overwrite: true });
    expect(actionOf('pull', status, { force: true })).toEqual({ action: 'download', overwrite: true });
  });
});

describe('classify', () => {
  it('reads same bytes from a plain ETag that equals the local MD5', () => {
    expect(classify(A, remoteFacts({ key: 'k', size: 3, etag: A.md5 }, PLAIN), undefined)).toBe('same');
  });

  it('reads an unchanged store object from its sha256 when only its version is new', () => {
    const copied = { ...remote('v2'), sha256: A.sha256 };
    expect(classify(B, copied, { sha256: A.sha256, version: 'v1' })).toBe('local-changed');
    expect(classify(A, copied, { sha256: A.sha256, version: 'v1' })).toBe('same');
    expect(classify(A, { ...remote('v2'), sha256: C.sha256 }, { sha256: A.sha256, version: 'v1' })).toBe('store-changed');
  });

  it('keeps a conflict when the record matches but the store sha256 differs', () => {
    expect(classify(A, { ...remote('v1'), sha256: C.sha256 }, { sha256: A.sha256, version: 'v1' })).toBe('conflict');
  });
});

describe('remoteFacts', () => {
  it('takes the ETag as the version and no MD5 from a multipart ETag', () => {
    expect(remoteFacts({ key: 'k', size: 9, etag: 'abc-2', metadata: { sha256: A.sha256 } }, PLAIN)).toEqual({ key: 'k', size: 9, version: 'abc-2', sha256: A.sha256 });
  });

  it('takes the sha256 metadata as the version when the store gives no ETag', () => {
    expect(remoteFacts({ key: 'k', size: 9, metadata: { sha256: B.sha256 } }, PLAIN).version).toBe(B.sha256);
  });

  it('takes the listed checksum of a bunny store as the version and the sha256', () => {
    const facts = remoteFacts({ key: 'k', size: 9, etag: A.sha256.toUpperCase() }, BUNNY);
    expect(facts).toEqual({ key: 'k', size: 9, version: A.sha256.toUpperCase(), sha256: A.sha256 });
    expect(classify(A, facts, undefined)).toBe('same');
  });
});
