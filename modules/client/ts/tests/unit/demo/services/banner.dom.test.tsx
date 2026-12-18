// jsdom: the banner of a demo build.
import { afterEach, describe, expect, it } from 'vitest';
import { drawTelegramBackButton } from '../../../../src/demo/services/back-button.mts';
import { DEMO_BANNER_TEXT, DEMO_DOCS_URL, mountDemoBanner } from '../../../../src/demo/services/banner.mts';
import { drawPwaStatus } from '../../../../src/demo/services/pwa-status.mts';

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.removeAttribute('style');
});

describe('mountDemoBanner', () => {
  it('says that the data is a sample and links to the docs', () => {
    const banner = mountDemoBanner(document, [{ href: '/app/ui-elements', label: 'UI elements' }]);
    expect(banner.getAttribute('role')).toBe('note');
    expect(banner.textContent).toContain(DEMO_BANNER_TEXT);
    expect(DEMO_BANNER_TEXT).toBe('Example with sample data. Changes stay until you reload.');
    const links = [...banner.querySelectorAll('a')].map((a) => [a.getAttribute('href'), a.textContent, a.target]);
    expect(links).toEqual([
      [DEMO_DOCS_URL, 'Framework docs', '_blank'],
      ['/app/ui-elements', 'UI elements', ''],
    ]);
  });

  it('goes after the Telegram host bar', () => {
    const drawn = drawTelegramBackButton(document, 'light');
    const banner = mountDemoBanner(document);
    expect(drawn.bar.nextElementSibling).toBe(banner);
  });

  it('goes after the status area of the installed app', () => {
    const status = drawPwaStatus(document, 'dark');
    const banner = mountDemoBanner(document);
    expect(status.nextElementSibling).toBe(banner);
  });
});
