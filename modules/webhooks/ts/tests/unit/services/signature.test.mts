// The shared signature cases of fixtures/signatures/vectors.json. The Python side checks the same file.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { sweep } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { hmacSha256Hex, type InboundVerifier, lwSignature, signerHeader, standardWebhooks, verifyInbound } from '../../../src/index.mts';

interface Vector {
  name: string;
  scheme: 'lw' | 'hmac' | 'standard';
  secret: string;
  body: string;
  nowSec: number;
  headers: Record<string, string>;
  header?: string;
  idHeader?: string;
  expect: { ok: true; id: string | null; timestamp: number | null; dedupeKey: string | null } | { ok: false; code: string };
}

const { vectors } = JSON.parse(readFileSync(join(import.meta.dirname, '../../../../fixtures/signatures/vectors.json'), 'utf8')) as { vectors: Vector[] };

function verifierOf(v: Vector): InboundVerifier {
  if (v.scheme === 'lw') return lwSignature(v.secret);
  if (v.scheme === 'standard') return standardWebhooks(v.secret);
  return hmacSha256Hex(v.header ?? '', v.secret, v.idHeader ? { idHeader: v.idHeader } : {});
}

function run(v: Vector): Vector['expect'] {
  try {
    const out = verifyInbound(new Uint8Array(Buffer.from(v.body, 'base64')), v.headers, verifierOf(v), { now: v.nowSec * 1000 });
    return { ok: true, id: out.id ?? null, timestamp: out.timestamp ?? null, dedupeKey: out.dedupeKey ?? null };
  } catch (error) {
    if (error instanceof LaunchwrightError) return { ok: false, code: error.code };
    throw error;
  }
}

describe('shared signature cases', () => {
  it('reads more than five shared cases', () => {
    expect(vectors.length).toBeGreaterThan(5);
  });

  it('gives the expected result of every shared case', async () => {
    await sweep(vectors, (v) => {
      expect(run(v), v.name).toEqual(v.expect);
    });
  });
});

describe('signerHeader', () => {
  const example = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', '..', 'fixtures', 'signatures', 'timestamp-body-v1.json'), 'utf8')) as {
    secret: string;
    timestampSec: number;
    deliveryId: string;
    body: string;
    signature: string;
  };

  it('signs t.body with version v1 as the wire example', () => {
    expect(signerHeader({ version: 'v1', content: 't.body' }, example.secret, example.timestampSec, example.deliveryId, example.body)).toBe(example.signature);
  });

  it('signs t.id.body as the Lw-Signature scheme', () => {
    const header = signerHeader({ version: 'v2', content: 't.id.body' }, example.secret, example.timestampSec, example.deliveryId, example.body);
    const v = verifyInbound(new TextEncoder().encode(example.body), new Headers({ 'lw-signature': header, 'lw-delivery': example.deliveryId }), lwSignature(example.secret), {
      now: example.timestampSec * 1000,
    });
    expect(v.id).toBe(example.deliveryId);
  });
});
