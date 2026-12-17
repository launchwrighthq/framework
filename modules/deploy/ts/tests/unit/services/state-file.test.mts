import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { copyStatus, isNoState, parseState, withSerial } from '../../../src/services/state-file.mts';
import { makeState } from '../../support/state-files.mts';

const encode = (doc: unknown): Uint8Array => new TextEncoder().encode(typeof doc === 'string' ? doc : JSON.stringify(doc));

describe('withSerial', () => {
  it('changes the serial and keeps the lineage, the resources and the outputs', () => {
    const before = makeState({ lineage: 'l-1', serial: 4, resources: 2, secret: 'kept-value' });
    const after = withSerial(before, 11);
    const doc = JSON.parse(new TextDecoder().decode(before)) as Record<string, unknown>;
    expect(JSON.parse(new TextDecoder().decode(after))).toEqual({ ...doc, serial: 11 });
  });

  it('refuses a whole number past 2^53, which the parse would round', () => {
    const bytes = encode('{"version":4,"serial":1,"lineage":"l-1","resources":[{"id":9007199254740993}]}');
    expect(() => withSerial(bytes, 2)).toThrow(expect.objectContaining({ code: 'deploy.state.parse' }));
  });
});

describe('isNoState', () => {
  it('reads the empty state of a missing store as no state', () => {
    const empty = JSON.stringify({ version: 4, terraform_version: '1.15.8', serial: 0, lineage: '', outputs: {}, resources: [], check_results: null }, null, 2);
    expect([isNoState(''), isNoState('\n'), isNoState(empty)]).toEqual([true, true, true]);
  });

  it('reads a state with a lineage as a state', () => {
    expect(isNoState(new TextDecoder().decode(makeState({ serial: 0 })))).toBe(false);
  });
});

describe('parseState', () => {
  it('reads the lineage, serial, resource count and hash', () => {
    const bytes = makeState({ lineage: 'l-1', serial: 7, resources: 3 });
    expect(parseState(bytes)).toEqual({ lineage: 'l-1', serial: 7, resources: 3, sha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
  });

  it('gives one hash to two pulls that order check_results and the keys differently', () => {
    // Terraform writes check_results from a map, so two pulls of serial 2 differed in bytes on 2026-12-16.
    const a = { name: 'aws_instance.web', kind: 'resource', status: 'pass', objects: [{ address: 'b', status: 'pass' }, { address: 'a', status: 'pass' }] };
    const b = { name: 'var.region', kind: 'var', status: 'pass', objects: null };
    const first = encode({ version: 4, serial: 2, lineage: 'l-1', resources: [], check_results: [a, b] });
    const second = encode({ lineage: 'l-1', serial: 2, version: 4, resources: [], check_results: [b, { ...a, objects: [...a.objects].reverse() }] });
    const changed = encode({ version: 4, serial: 2, lineage: 'l-1', resources: [], check_results: [{ ...a, status: 'fail' }, b] });
    expect(new TextDecoder().decode(first) === new TextDecoder().decode(second)).toBe(false);
    expect([parseState(first).sha256 === parseState(second).sha256, parseState(first).sha256 === parseState(changed).sha256]).toEqual([true, false]);
  });

  it('keeps the order of the resources in the hash', () => {
    const r = (name: string) => ({ mode: 'managed', type: 'null_resource', name, instances: [] });
    const first = encode({ version: 4, serial: 2, lineage: 'l-1', resources: [r('a'), r('b')] });
    const second = encode({ version: 4, serial: 2, lineage: 'l-1', resources: [r('b'), r('a')] });
    expect(parseState(first).sha256 === parseState(second).sha256).toBe(false);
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
