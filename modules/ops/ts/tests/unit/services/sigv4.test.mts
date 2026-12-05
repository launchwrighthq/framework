import { describe, expect, it } from 'vitest';
import { signGet } from '../../../src/index.mts';
import { EMPTY_PAYLOAD_SHA256, signingKey, stamps } from '../../../src/services/sigv4.mts';

describe('signingKey', () => {
  it('matches the derived key of the AWS SigV4 documentation example', () => {
    // https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_sigv-create-signed-request.html
    expect(signingKey('wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY', '20150830', 'us-east-1', 'iam').toString('hex')).toBe(
      'c4afb1cc5771d871763a393e44b703571b55cc28424d1a5e86da6ed3c154a4b9',
    );
  });
});

describe('signGet', () => {
  it('signs host, the payload hash and the date, and sends no host header', () => {
    const at = new Date('2026-11-11T12:00:00.000Z');
    const signed = signGet({ endpoint: 'https://fsn1.your-objectstorage.com/', path: '/', region: 'fsn1', accessKeyId: 'AKID', secretAccessKey: 'secret', at });
    expect(signed.url).toBe('https://fsn1.your-objectstorage.com/');
    expect(Object.keys(signed.headers).sort()).toEqual(['authorization', 'x-amz-content-sha256', 'x-amz-date']);
    expect(signed.headers['x-amz-date']).toBe(stamps(at).amzDate);
    expect(signed.headers['x-amz-content-sha256']).toBe(EMPTY_PAYLOAD_SHA256);
    expect(signed.headers.authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKID\/20261111\/fsn1\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/,
    );
  });
});
