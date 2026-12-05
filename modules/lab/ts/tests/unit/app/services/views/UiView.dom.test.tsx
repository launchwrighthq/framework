import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { LabApp } from '../../../../../src/app/services/shell/LabApp.tsx';
import type { LoadedDetail } from '../../../../../src/app/services/types.mts';
import { button, click, mount, pressKey, settle, text, unmountAll } from '../../../../support/app-dom.tsx';
import { fakeLabApi, makeDetail } from '../../../../support/lab-api.mts';

async function open(detail: LoadedDetail, search = ''): Promise<HTMLElement> {
  window.history.replaceState(null, '', `/lab/pricing/${search}`);
  return mount(<LabApp api={fakeLabApi({ details: { pricing: detail } })} />);
}

const frames = (host: HTMLElement): string[] => [...host.querySelectorAll('.lab-frame iframe')].map((f) => f.getAttribute('src') ?? '');

/** Does what the frame runtime of a live frame does: names the states of the variant on `<html>`, then the frame loads. */
async function frameNames(frame: Element, states: string[]): Promise<void> {
  const iframe = frame as HTMLIFrameElement;
  // jsdom does not load the frame page, so the document of the frame starts with no `<html>`.
  const doc = iframe.contentDocument!;
  const html = doc.documentElement ?? doc.appendChild(doc.createElement('html'));
  html.dataset.labStates = JSON.stringify(states);
  await act(async () => iframe.dispatchEvent(new Event('load')));
  await settle();
}

afterEach(() => {
  unmountAll();
  window.history.replaceState(null, '', '/');
});

describe('UiView', () => {
  it('shows each variant on phone and desktop in grid mode at the real viewport', async () => {
    const host = await open(makeDetail());
    expect(frames(host)).toEqual([
      '/lab/cell/pricing/current?device=phone&platform=web&theme=light&locale=en',
      '/lab/cell/pricing/current?device=desktop&platform=web&theme=light&locale=en',
      '/lab/cell/pricing/a?device=phone&platform=web&theme=light&locale=en',
      '/lab/cell/pricing/a?device=desktop&platform=web&theme=light&locale=en',
    ]);
    const phone = host.querySelector('.lab-frame iframe')!;
    expect([phone.getAttribute('width'), phone.getAttribute('height')]).toEqual(['390', '844']);
    expect(text(host.querySelector('.lab-frame figcaption')!)).toBe('Phone, web390 x 844open alone');
  });

  it('keeps a switcher choice in the URL and draws the Mini App bar on Telegram', async () => {
    const host = await open(makeDetail());
    await click(button(host.querySelector('[aria-label="Platform"]')!, 'Telegram'));
    expect(new URLSearchParams(window.location.search).get('platform')).toBe('telegram');
    expect(host.querySelectorAll('.lab-tg-bar')).toHaveLength(4);
    expect(host.querySelector('.lab-frame iframe')!.getAttribute('height')).toBe('788');
  });

  it('opens the view that the URL names', async () => {
    const host = await open(makeDetail(), '?variants=a&device=tablet&theme=dark');
    expect(frames(host)).toEqual(['/lab/cell/pricing/a?device=tablet&platform=web&theme=dark&locale=en']);
  });

  it('changes the variant of focus mode with the number and arrow keys', async () => {
    const host = await open(makeDetail(), '?mode=focus');
    expect(frames(host)).toEqual(['/lab/cell/pricing/current?device=phone&platform=web&theme=light&locale=en']);
    await pressKey('2');
    expect(frames(host)[0]).toContain('/lab/cell/pricing/a?');
    expect(new URLSearchParams(window.location.search).get('variant')).toBe('a');
    await pressKey('ArrowRight');
    expect(frames(host)[0]).toContain('/lab/cell/pricing/current?');
  });

  it('shows the second device in focus mode when the device switcher picks it', async () => {
    const host = await open(makeDetail(), '?mode=focus');
    await click(button(host.querySelector('[aria-label="Device"]')!, 'Desktop'));
    expect(frames(host)).toEqual(['/lab/cell/pricing/current?device=desktop&platform=web&theme=light&locale=en']);
  });

  it('shows the shots of a closed experiment in place of live frames', async () => {
    const shot = '/lab/files/lab/pricing/shots/a-default-phone-web.webp';
    const host = await open(makeDetail({ status: 'picked', picked: ['a'] }, { shots: [shot] }), '?variants=a&device=phone');
    expect(frames(host)).toEqual([]);
    expect(host.querySelector('.lab-frame img')!.getAttribute('src')).toBe(shot);
  });

  it('lists the states that a live frame names and shows each of them in grid mode', async () => {
    const host = await open(makeDetail());
    expect(host.querySelector('[aria-label="State"]')).toBeNull();
    await frameNames(host.querySelector('iframe[src^="/lab/cell/pricing/current?"]')!, ['empty', 'many']);
    expect([...host.querySelectorAll('[aria-label="State"] button')].map((b) => [b.textContent, b.getAttribute('aria-pressed')])).toEqual([
      ['empty', 'true'],
      ['many', 'true'],
    ]);
    expect(frames(host)).toEqual([
      '/lab/cell/pricing/current?device=phone&platform=web&theme=light&locale=en&state=empty',
      '/lab/cell/pricing/current?device=desktop&platform=web&theme=light&locale=en&state=empty',
      '/lab/cell/pricing/current?device=phone&platform=web&theme=light&locale=en&state=many',
      '/lab/cell/pricing/current?device=desktop&platform=web&theme=light&locale=en&state=many',
      '/lab/cell/pricing/a?device=phone&platform=web&theme=light&locale=en',
      '/lab/cell/pricing/a?device=desktop&platform=web&theme=light&locale=en',
    ]);
  });

  it('keeps the states on in the URL and shows only those', async () => {
    const host = await open(makeDetail(), '?variants=current&device=phone');
    await frameNames(host.querySelector('.lab-frame iframe')!, ['empty', 'many']);
    await click(button(host.querySelector('[aria-label="State"]')!, 'empty'));
    expect(new URLSearchParams(window.location.search).get('state')).toBe('many');
    expect(frames(host)).toEqual(['/lab/cell/pricing/current?device=phone&platform=web&theme=light&locale=en&state=many']);
  });

  it('shows one shot per state that the shot names of a closed experiment name', async () => {
    const shots = ['a-empty-phone-web.webp', 'a-many-phone-web.webp'].map((name) => `/lab/files/lab/pricing/shots/${name}`);
    const host = await open(makeDetail({ status: 'picked', picked: ['a'] }, { shots }), '?variants=a&device=phone');
    expect([...host.querySelectorAll('.lab-frame img')].map((img) => img.getAttribute('src'))).toEqual(shots);
  });

  it('shows a custom page inside the device frames', async () => {
    const detail = makeDetail({ custom: { page: 'index.html', reason: 'adopted' } }, { customUrl: '/lab/files/lab/pricing/index.html' });
    const host = await open(detail, '?variants=current&device=phone');
    expect(frames(host)).toEqual(['/lab/files/lab/pricing/index.html?variant=current&device=phone&platform=web&theme=light&locale=en']);
  });
});
