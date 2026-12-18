// The banner at the top of a demo build. It says that the data is a sample and that a write stays
// in memory until a reload, and it links to the framework docs.
import { TELEGRAM_BAR_ATTR } from './back-button.mts';
import { PWA_STATUS_ATTR } from './pwa-status.mts';

export const DEMO_BANNER_TEXT = 'Example with sample data. Changes stay until you reload.';
export const DEMO_DOCS_URL = 'https://launchwrighthq.github.io/framework/';

/** The attribute of the banner element. */
export const DEMO_BANNER_ATTR = 'data-lw-demo-banner';

/** A link of the banner after the docs link, such as the UI elements pages. */
export interface BannerLink {
  href: string;
  label: string;
}

function link(doc: Document, href: string, label: string): HTMLAnchorElement {
  const a = doc.createElement('a');
  a.href = href;
  a.textContent = label;
  a.style.cssText = 'color:inherit;text-decoration:underline;margin-left:12px';
  return a;
}

/**
 * Puts the banner after the host chrome at the start of the body, and gives it. The docs
 * link opens a new tab; the other links stay in the app.
 */
export function mountDemoBanner(doc: Document, links: readonly BannerLink[] = []): HTMLElement {
  const banner = doc.createElement('div');
  banner.setAttribute(DEMO_BANNER_ATTR, '');
  banner.setAttribute('role', 'note');
  banner.style.cssText = 'padding:6px 12px;font:13px/1.4 system-ui,sans-serif;background:#1e293b;color:#f8fafc;text-align:center';
  const text = doc.createElement('span');
  text.textContent = DEMO_BANNER_TEXT;
  const docs = link(doc, DEMO_DOCS_URL, 'Framework docs');
  docs.target = '_blank';
  docs.rel = 'noopener external';
  banner.append(text, docs, ...links.map((l) => link(doc, l.href, l.label)));
  const bar = doc.body.querySelector(`:scope > [${TELEGRAM_BAR_ATTR}], :scope > [${PWA_STATUS_ATTR}]`);
  if (bar === null) doc.body.prepend(banner);
  else bar.after(banner);
  return banner;
}
