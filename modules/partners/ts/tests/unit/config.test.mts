// The value of config `partners.googleServiceAccount` from the env key PARTNERS_GOOGLE_SERVICE_ACCOUNT.
// The key file below is a fake: its private key is a fixed text, not a key.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { googleServiceAccountOf, partnersConfig } from '../../src/config.mts';

const FILE = { type: 'service_account', project_id: 'podcasts-ads', client_email: 'ads@podcasts-ads.iam.gserviceaccount.com', private_key: 'fake-private-key-text', client_id: '1234567890' };

const codeOf = (text: string): string => {
  try {
    googleServiceAccountOf(text);
  } catch (err) {
    return err instanceof LaunchwrightError && err.cause !== undefined ? err.code : 'other';
  }
  return 'none';
};

describe('googleServiceAccountOf', () => {
  it('keeps the email and the private key of a key file, which the strict config takes', () => {
    const key = googleServiceAccountOf(JSON.stringify(FILE));
    expect(key).toEqual({ client_email: FILE.client_email, private_key: FILE.private_key });
    expect(partnersConfig.parse({ googleServiceAccount: key }).googleServiceAccount).toEqual(key);
  });

  it('gives undefined for a missing or blank value', () => {
    expect([googleServiceAccountOf(undefined), googleServiceAccountOf('  ')]).toEqual([undefined, undefined]);
    expect(partnersConfig.parse({ googleServiceAccount: googleServiceAccountOf(undefined) }).googleServiceAccount).toBeUndefined();
  });

  it('refuses text that is not JSON or a file without both fields, with a cause', () => {
    expect(codeOf('{not json')).toBe('partners.config.google_service_account');
    expect(codeOf(JSON.stringify({ client_email: FILE.client_email }))).toBe('partners.config.google_service_account');
    expect(codeOf('"a string"')).toBe('partners.config.google_service_account');
  });

  it('never puts the private key in the refusal message', () => {
    const text = JSON.stringify({ private_key: FILE.private_key });
    expect(() => googleServiceAccountOf(text)).toThrow(expect.objectContaining({ message: expect.not.stringContaining(FILE.private_key) }));
  });
});
