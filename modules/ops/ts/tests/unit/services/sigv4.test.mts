import { amzDate, EMPTY_SHA256 } from '@launchwrighthq/kernel/crypto';
import { describe, expect, it } from 'vitest';
import { signGet } from '../../../src/index.mts';

describe('signGet', () => {
  it('signs host, the payload hash and the date, and sends no host header', () => {
    const at = new Date('2026-11-11T12:00:00.000Z');
    const signed = signGet({ endpoint: 'https://fsn1.your-objectstorage.com/', path: '/', region: 'fsn1', accessKeyId: 'AKID', secretAccessKey: 'secret', at });
    expect(signed.url).toBe('https://fsn1.your-objectstorage.com/');
    expect(Object.keys(signed.headers).sort()).toEqual(['authorization', 'x-amz-content-sha256', 'x-amz-date']);
    expect(signed.headers['x-amz-date']).toBe(amzDate(at));
    expect(signed.headers['x-amz-content-sha256']).toBe(EMPTY_SHA256);
    expect(signed.headers.authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKID\/20261111\/fsn1\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/,
    );
  });
});
