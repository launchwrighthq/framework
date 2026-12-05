import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readVersionFile } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { browserEnvelope, type BrowserErrorEvent, parseBrowserDsn, parseBrowserStack } from '../../../../src/browser/index.mts';

/** The root `VERSION`: every framework package has it, the client name included. */
const FRAMEWORK_VERSION = readVersionFile(join(dirname(fileURLToPath(import.meta.url)), '../../../../../../..'));

describe('parseBrowserDsn', () => {
  it('puts the public key in the envelope query and keeps a path prefix', () => {
    expect(parseBrowserDsn('https://k1@glitchtip.example.com/sub/3').envelopeUrl).toBe(
      `https://glitchtip.example.com/sub/api/3/envelope/?sentry_key=k1&sentry_version=7&sentry_client=launchwright.observe.browser%2F${FRAMEWORK_VERSION}`,
    );
  });

  it('refuses a DSN without a key and does not quote it', () => {
    expect(() => parseBrowserDsn('https://errors.example.com/3')).toThrow('observe/browser: the DSN needs the form https://<public key>@<host>/<project id>');
  });
});

describe('parseBrowserStack', () => {
  it('reads V8 and Gecko frames, the oldest call first', () => {
    const v8 = 'Error: x\n    at inner (https://a.example/assets/app.js:10:5)\n    at https://a.example/assets/app.js:20:7';
    expect(parseBrowserStack(v8)).toEqual([
      { filename: 'https://a.example/assets/app.js', lineno: 20, colno: 7 },
      { function: 'inner', filename: 'https://a.example/assets/app.js', lineno: 10, colno: 5 },
    ]);
    expect(parseBrowserStack('inner@https://a.example/assets/app.js:3:4\n@https://a.example/assets/app.js:9:1')).toEqual([
      { filename: 'https://a.example/assets/app.js', lineno: 9, colno: 1 },
      { function: 'inner', filename: 'https://a.example/assets/app.js', lineno: 3, colno: 4 },
    ]);
  });
});

describe('browserEnvelope', () => {
  it('writes the envelope header, the item header with the byte length and the event', () => {
    const event = { event_id: 'e'.repeat(32), exception: { values: [{ type: 'Error', value: 'é' }] } } as unknown as BrowserErrorEvent;
    const [head, item, payload, rest] = browserEnvelope(event, 'https://k@h/1', '2027-01-15T08:00:00.000Z').split('\n');
    expect(JSON.parse(head!)).toEqual({ event_id: 'e'.repeat(32), sent_at: '2027-01-15T08:00:00.000Z', dsn: 'https://k@h/1' });
    expect(JSON.parse(item!)).toEqual({ type: 'event', content_type: 'application/json', length: Buffer.byteLength(payload!) });
    expect(rest).toBe('');
  });
});
