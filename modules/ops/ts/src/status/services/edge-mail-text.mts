// HTML mail as plain text for the chat. Each link stays as `label (url)`, so an alert link still
// works in the Telegram message.

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Decodes the named entities above and every numeric entity. An unknown entity stays as it is. */
export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]{2,8});/gi, (whole, ref: string) => {
    if (ref.startsWith('#')) {
      const code = ref[1] === 'x' || ref[1] === 'X' ? Number.parseInt(ref.slice(2), 16) : Number.parseInt(ref.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return NAMED[ref.toLowerCase()] ?? whole;
  });
}

function stripTags(html: string): string {
  return html.replace(/<[^>]*>/g, ' ');
}

/** One link as text: the label and the URL, or the URL alone when the label is empty or the same. */
function linkText(href: string, label: string): string {
  const url = decodeEntities(href.trim());
  const text = decodeEntities(stripTags(label)).replace(/\s+/g, ' ').trim();
  return text === '' || text === url ? ` ${url} ` : ` ${text} (${url}) `;
}

/**
 * The text of an HTML body: no script, style or head, one line per block or `<br>`, no empty
 * line, each link kept. A line break in the HTML source is a space, as a browser shows it.
 */
export function htmlToText(html: string): string {
  const text = html
    .replace(/\s+/g, ' ')
    .replace(/<(script|style|head|title)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a\s*>/gi, (_m, d?: string, s?: string, b?: string, label = '') => linkText(d ?? s ?? b ?? '', label))
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<\/(p|div|tr|li|h[1-6]|table|ul|ol|blockquote|section|header|footer)\s*>/gi, '\n');
  return decodeEntities(stripTags(text))
    .split('\n')
    .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim())
    .filter((line) => line !== '')
    .join('\n');
}
