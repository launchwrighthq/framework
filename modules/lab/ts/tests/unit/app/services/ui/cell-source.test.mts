import { describe, expect, it } from 'vitest';
import { cellSource } from '../../../../../src/app/services/ui/cell-source.mts';
import { readyDetail } from '../../../../support/lab-api.mts';

const choice = { device: 'phone', platform: 'telegram', theme: 'dark', locale: 'en', state: '' };

describe('cellSource', () => {
  it('gives the live frame page of an open experiment with the switcher values', () => {
    expect(cellSource(readyDetail(), 'a', choice)).toEqual({ kind: 'live', src: '/lab/cell/pricing/a?device=phone&platform=telegram&theme=dark&locale=en' });
  });

  it('gives the shot of a closed experiment', () => {
    const shot = '/lab/files/lab/pricing/shots/a-default-phone-telegram.webp';
    const detail = readyDetail({ status: 'picked', picked: ['a'] }, { shots: [shot] });
    expect(cellSource(detail, 'a', choice)).toEqual({ kind: 'shot', src: shot });
  });

  it('names the shot that a closed experiment lacks', () => {
    const detail = readyDetail({ status: 'dropped', reason: 'no buyer' });
    expect(cellSource(detail, 'a', choice)).toEqual({ kind: 'missing', shot: 'a-default-phone-telegram.webp' });
  });

  it('frames the custom page with the variant and the switcher values', () => {
    const detail = readyDetail({ custom: { page: 'index.html', reason: 'adopted' } }, { customUrl: '/lab/files/lab/pricing/index.html' });
    expect(cellSource(detail, 'a', choice)).toEqual({ kind: 'live', src: '/lab/files/lab/pricing/index.html?variant=a&device=phone&platform=telegram&theme=dark&locale=en' });
  });
});
