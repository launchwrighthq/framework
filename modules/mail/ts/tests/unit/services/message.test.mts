import { describe, expect, it } from 'vitest';
import { normalizeMessage } from '../../../src/services/message.mts';

const driver = { name: 'fake', supports: () => true };

function attach(contentType: string): ReturnType<typeof normalizeMessage> {
  return normalizeMessage({ from: 'show@example.com', to: 'ada@example.com', subject: 'Notes', text: 'hi', attachments: [{ filename: 'note.txt', content: 'hello', contentType }] }, driver);
}

describe('normalizeMessage: attachment contentType', () => {
  it.each([
    ['text/plain'],
    ['text/plain; charset=utf-8'],
    ['text/plain;charset=utf-8'],
    ['text/calendar ; method=REQUEST ; charset="utf-8"'],
    ['application/x-stuff; title="a \\"quoted\\" name; with a semicolon"'],
    [`application/pdf; name=${'a'.repeat(255 - 'application/pdf; name='.length)}`],
  ])('accepts the media type %s', (contentType) => {
    expect(attach(contentType).attachments).toEqual([{ filename: 'note.txt', content: new TextEncoder().encode('hello'), contentType }]);
  });

  it.each([
    ['a CR and an LF after the subtype', 'text/plain\r\nBcc: eve@example.com'],
    ['an LF in a parameter value', 'text/plain; charset=utf-8\nX-Injected: 1'],
    ['a CR in a quoted value', 'text/plain; name="a\rb"'],
    ['a control character in a quoted value', 'text/plain; name="a\x00b"'],
    ['a control character in a token value', 'text/plain; charset=utf\x078'],
    ['a parameter with no value', 'text/plain; charset'],
    ['an open quoted value', 'text/plain; name="a'],
    ['no subtype', 'text'],
    ['more than 255 characters', `application/pdf; name=${'a'.repeat(256 - 'application/pdf; name='.length)}`],
  ])('refuses a media type with %s', (_name, contentType) => {
    expect(() => attach(contentType)).toThrow(expect.objectContaining({ code: 'mail.message.invalid', context: { field: 'attachments.0.contentType' } }));
  });
});
