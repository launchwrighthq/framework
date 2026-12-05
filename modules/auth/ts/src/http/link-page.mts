// The confirm page of a magic link. A GET only shows this page; the form POSTs the token, so a
// mail scanner that opens the link does not spend it. The page loads nothing from another origin.
import { createHash } from 'node:crypto';
import { escapeHtml } from '@launchwrighthq/kernel';

const STYLE =
  'body{font-family:system-ui,sans-serif;margin:0;display:grid;place-items:center;min-height:100vh;background:#f6f6f4;color:#1c1c1a}' +
  'main{max-width:22rem;padding:1.5rem;text-align:center}' +
  'button{font:inherit;padding:.6rem 1.4rem;border:0;border-radius:.4rem;background:#1c1c1a;color:#fff;cursor:pointer}' +
  '@media (prefers-color-scheme:dark){body{background:#1c1c1a;color:#f6f6f4}button{background:#f6f6f4;color:#1c1c1a}}';

const STYLE_HASH = `sha256-${createHash('sha256').update(STYLE).digest('base64')}`;

/** The origins of absolute redirect targets. The form-action rule must allow them, because it also applies to the 303 after the POST. */
function redirectOrigins(targets: readonly string[]): string[] {
  const out = new Set<string>();
  for (const target of targets) {
    if (!/^https?:\/\//i.test(target)) continue;
    out.add(new URL(target).origin);
  }
  return [...out];
}

/**
 * The confirm page: one form that POSTs `token` and `csrf` to the URL of the page (no `action`
 * attribute). The page is the same for a valid and an invalid token.
 */
export function linkConfirmPage(token: string, csrf: string, redirects: readonly string[]): Response {
  const html =
    '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="robots" content="noindex, nofollow"><meta name="referrer" content="no-referrer">' +
    `<title>Sign in</title><style>${STYLE}</style></head><body><main>` +
    '<h1>Sign in</h1><p>Press the button to finish signing in.</p>' +
    `<form method="post"><input type="hidden" name="token" value="${escapeHtml(token)}">` +
    `<input type="hidden" name="csrf" value="${escapeHtml(csrf)}">` +
    '<button type="submit">Sign in</button></form></main></body></html>';
  const formAction = ["'self'", ...redirectOrigins(redirects)].join(' ');
  return new Response(html, {
    status: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      'x-robots-tag': 'noindex, nofollow',
      'x-content-type-options': 'nosniff',
      'content-security-policy': `default-src 'none'; style-src '${STYLE_HASH}'; form-action ${formAction}; base-uri 'none'; frame-ancestors 'none'`,
    },
  });
}
