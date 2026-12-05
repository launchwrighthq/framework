import { describe, expect, it } from 'vitest';
import { amzDate, EMPTY_SHA256, signingKey, sigv4 } from '../../../src/services/sigv4.mts';

const VECTOR = { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY', region: 'us-east-1', service: 'service' };

describe('signingKey', () => {
  it('matches the derived key of the AWS SigV4 documentation example', () => {
    // https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_sigv-create-signed-request.html
    expect(signingKey(VECTOR.secretAccessKey, '20150830', 'us-east-1', 'iam').toString('hex')).toBe('c4afb1cc5771d871763a393e44b703571b55cc28424d1a5e86da6ed3c154a4b9');
  });
});

describe('sigv4', () => {
  it('signs the AWS get-vanilla test vector', () => {
    const auth = sigv4(VECTOR, { method: 'GET', path: '/', headers: { Host: 'example.amazonaws.com', 'X-Amz-Date': '20150830T123600Z' }, payloadHash: EMPTY_SHA256 });
    expect(auth).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31',
    );
  });

  it('refuses a request without the x-amz-date header', () => {
    expect(() => sigv4(VECTOR, { method: 'GET', path: '/', headers: { host: 'example.amazonaws.com' }, payloadHash: EMPTY_SHA256 })).toThrow(
      expect.objectContaining({ code: 'kernel.sigv4.date' }),
    );
  });
});

describe('amzDate', () => {
  it('gives the basic ISO form without milliseconds', () => {
    expect(amzDate(new Date('2015-08-30T12:36:00.123Z'))).toBe('20150830T123600Z');
  });
});
