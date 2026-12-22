import { describe, expect, it } from 'vitest';
import { phoneOf } from '../../../src/services/phone.mts';

describe('phoneOf', () => {
  it('reads the number, the country and a hint with the last two digits', () => {
    expect(phoneOf(' +44 7700 900-017 ')).toEqual({ number: '+447700900017', country: 'GB', hint: '+44 \u00b7\u00b7\u00b7 17' });
    expect(phoneOf('380441234567')).toMatchObject({ number: '+380441234567', country: 'UA' });
    expect(phoneOf('+1 202 555 0143')).toMatchObject({ country: 'US' });
  });

  it('gives no country for a calling code outside the table', () => {
    expect(phoneOf('+8881234567')).toMatchObject({ country: null, hint: '+\u00b7\u00b7\u00b7 67' });
  });

  it('refuses a text that is no number, without the text in the error', () => {
    for (const text of ['', '+0123456789', '12345', '+44 77oo 900017']) {
      expect(() => phoneOf(text)).toThrow(expect.objectContaining({ code: 'userbots.phone.invalid', message: expect.not.stringContaining('77oo') }));
    }
  });
});
