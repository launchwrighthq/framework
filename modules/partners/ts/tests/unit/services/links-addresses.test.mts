import { describe, expect, it } from 'vitest';
import { directFaces } from '../../../src/services/links-addresses.mts';

describe('directFaces', () => {
  it('gives the web, Mini App and bot addresses of a token in face order', () => {
    expect(directFaces('r_0123456789', { origin: 'https://podcasts.example', path: '/', bot: 'podcasts_bot' })).toEqual([
      { kind: 'web', url: 'https://podcasts.example/?ref=r_0123456789' },
      { kind: 'miniapp', url: 'https://t.me/podcasts_bot?startapp=r_0123456789' },
      { kind: 'bot', url: 'https://t.me/podcasts_bot?start=r_0123456789' },
    ]);
  });

  it('leaves out each face whose address config lacks', () => {
    expect(directFaces('r_0123456789', { path: '/' })).toEqual([]);
  });
});
