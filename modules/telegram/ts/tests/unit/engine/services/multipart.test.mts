import { describe, expect, it } from 'vitest';
import { encodeMultipart } from '../../../../src/engine/services/multipart.mts';
import { inputFile } from '../../../../src/engine/services/types.mts';

const text = (bytes: Uint8Array): string => Buffer.from(bytes).toString('latin1');

describe('encodeMultipart', () => {
  it('writes each part between the boundary lines and ends with the closing line', () => {
    const { body, contentType } = encodeMultipart(
      [
        ['caption', 'a\nb'],
        ['photo', inputFile(new Uint8Array([1, 2]), 'p.png', 'image/png')],
      ],
      () => 'B1',
    );
    expect(contentType).toBe('multipart/form-data; boundary=B1');
    expect(text(body)).toBe(
      [
        '--B1\r\nContent-Disposition: form-data; name="caption"\r\n\r\na\nb\r\n',
        '--B1\r\nContent-Disposition: form-data; name="photo"; filename="p.png"\r\nContent-Type: image/png\r\n\r\n\x01\x02\r\n',
        '--B1--\r\n',
      ].join(''),
    );
  });

  it('keeps the UTF-8 bytes of a text value', () => {
    const { body } = encodeMultipart([['caption', 'hé \u{1f600}']], () => 'B1');
    expect(Buffer.from(body).includes(Buffer.from('hé \u{1f600}', 'utf8'))).toBe(true);
  });

  it('percent-encodes a quote, a CR and an LF of a part name and of a file name', () => {
    const { body } = encodeMultipart([['a"b', inputFile(new Uint8Array([1]), 'x"\r\ny.png', 'image/png')]], () => 'B1');
    expect(text(body)).toContain('name="a%22b"; filename="x%22%0D%0Ay.png"\r\n');
  });

  it('drops a boundary that a text part or a file part holds', () => {
    const boundaries = ['in-text', 'in-file', 'free'];
    const { contentType } = encodeMultipart(
      [
        ['caption', 'has in-text here'],
        ['photo', inputFile(new Uint8Array(Buffer.from('has in-file here')), 'p.png', 'image/png')],
      ],
      () => boundaries.shift() as string,
    );
    expect(contentType).toBe('multipart/form-data; boundary=free');
  });

  it('throws telegram.api.multipart when each boundary is in a part', () => {
    let asked = 0;
    const next = (): string => {
      asked += 1;
      return 'taken';
    };
    expect(() => encodeMultipart([['caption', 'taken']], next)).toThrow(expect.objectContaining({ code: 'telegram.api.multipart' }));
    expect(asked).toBe(4);
  });

  it('refuses a content type with a line break', () => {
    const file = inputFile(new Uint8Array([1]), 'p.png', 'image/png\r\nX-Injected: 1');
    expect(() => encodeMultipart([['photo', file]])).toThrow(expect.objectContaining({ code: 'telegram.api.multipart', context: { part: 'photo' } }));
  });

  it('takes a random boundary per call by default', () => {
    const first = encodeMultipart([['a', 'b']]).contentType;
    expect(first).toMatch(/^multipart\/form-data; boundary=----lw[0-9a-f]{32}$/);
    expect(encodeMultipart([['a', 'b']]).contentType).not.toBe(first);
  });
});
