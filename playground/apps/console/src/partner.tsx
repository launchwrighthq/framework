// The partner console: the pages of the partners module on the partner host (config
// `partners.host`). People enter it only through a one-time link, `/enter#t=<token>`.
import { ConsoleApp } from '@launchwrighthq/console/react';
import { PARTNERS_CSS, partnerConsoleProps } from '@launchwrighthq/partners/partner/react';
import { createRoot } from 'react-dom/client';

export function renderPartnerConsole(root: HTMLElement): void {
  document.head.append(Object.assign(document.createElement('style'), { textContent: PARTNERS_CSS }));
  createRoot(root).render(<ConsoleApp {...partnerConsoleProps()} brand="Playground partners" />);
}
