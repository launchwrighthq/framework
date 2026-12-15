import { createHash } from 'node:crypto';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { copyStatus, parseState } from '../../../src/services/state-file.mts';
import { makeState } from '../../support/state-files.mts';

const encode = (doc: unknown): Uint8Array => new TextEncoder().encode(typeof doc === 'string' ? doc : JSON.stringify(doc));

describe('parseState', () => {
  it('reads the lineage, serial, resource count and hash', () => {
    const bytes = makeState({ lineage: 'l-1', serial: 7, resources: 3 });
    expect(parseState(bytes)).toEqual({ lineage: 'l-1', serial: 7, resources: 3, sha256: createHash('sha256').update(bytes).digest('hex') });
  });

  it('counts zero resources for a state without the list', () => {
    expect(parseState(encode({ version: 4, serial: 1, lineage: 'l-1' })).resources).toBe(0);
  });

  it('refuses bad JSON without the body in the error', () => {
    // A JSON error message quotes a part of the text, so the error carries no cause.
    let error: LaunchwrightError | undefined;
    try {
      parseState(encode('{"password": "hunter2-secret"'));
    } catch (err) {
      if (!(err instanceof LaunchwrightError)) throw err;
      error = err;
    }
    expect([error?.code, error?.message.includes('hunter2'), error?.cause]).toEqual(['deploy.state.parse', false, undefined]);
  });

  it('refuses a state without a lineage', () => {
    expect(() => parseState(encode({ version: 4, serial: 1 }))).toThrow(expect.objectContaining({ code: 'deploy.state.parse' }));
  });
});

describe('copyStatus', () => {
  const facts = parseState(makeState({ lineage: 'l-1', serial: 4 }));

  it('reports a copy of the same serial and hash as present', () => {
    const copy = { lineage: 'l-1', serial: 4, sha256: facts.sha256 };
    expect(copyStatus('m', 'app', facts, copy, copy)).toBe('present');
  });

  it('refuses a copy of the same serial with another hash', () => {
    const copy = { lineage: 'l-1', serial: 4, sha256: 'f'.repeat(64) };
    expect(() => copyStatus('m', 'app', facts, copy, copy)).toThrow(expect.objectContaining({ code: 'deploy.state.diverged' }));
  });

  it('refuses a mirror whose newest copy has another lineage', () => {
    const newest = { lineage: 'l-2', serial: 3, sha256: 'a'.repeat(64) };
    expect(() => copyStatus('m', 'app', facts, newest, undefined)).toThrow(expect.objectContaining({ code: 'deploy.state.lineage' }));
  });
});
