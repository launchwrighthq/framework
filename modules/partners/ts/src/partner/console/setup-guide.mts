// The setup guide of S2S postbacks as a Markdown file, filled in with the links, the events and the
// fields of this partner. The page makes it from what it read, so it needs no route of its own.

import { fieldDoc } from '../../services/postback-fields.mts';

export interface GuideInput {
  links: ReadonlyArray<{ name: string; code: number; url: string | null }>;
  events: ReadonlyArray<{ name: string; label: string }>;
  fields: readonly string[];
}

const cell = (text: string): string => text.replace(/\|/g, '\\|');

export function setupGuide(input: GuideInput): string {
  const lines = [
    '# S2S postback setup guide',
    '',
    'A postback is a signed HTTPS request from our server to your tracker, once per event of a user who came through your link.',
    '',
    '## 1. Send the click id with each visit',
    '',
    'Add the click id of your tracker to a link address, for example `&c={clickid}`. The click id comes back in each postback.',
    '',
    '| Link | Code | Address |',
    '|---|---|---|',
    ...input.links.map((l) => `| ${cell(l.name)} | c${l.code} | ${l.url === null ? '-' : `\`${l.url}\``} |`),
    '',
    '## 2. Add the postback',
    '',
    'Open Integrations, then Create integration, and choose S2S postbacks. Paste the postback address of your tracker. A placeholder such as `{click_id}` takes the value of the event.',
    '',
    'The fields that a parameter or a placeholder can send:',
    '',
    '| Field | Type | Meaning |',
    '|---|---|---|',
    ...input.fields.map((f) => `| \`{${f}}\` | ${fieldDoc(f)?.type ?? '-'} | ${cell(fieldDoc(f)?.meaning ?? '-')} |`),
    '',
    '## 3. Choose the events',
    '',
    '| Event | Name in the request |',
    '|---|---|',
    ...input.events.map((e) => `| ${cell(e.label)} | \`${e.name}\` |`),
    '',
    'The first payment of a user comes once. When a postback sends both payment events, it is `user.paid_first` and not also `user.paid`.',
    '',
    '## 4. Check the signature',
    '',
    'Each request carries `Lw-Signature: t=<unix seconds>,v2=<hex HMAC-SHA256>`, `Lw-Event` and `Lw-Delivery`.',
    'The signed text is `<t>.<Lw-Delivery>.<content>`: the body of a POST, or the query of a GET without the `?`.',
    'Compute the HMAC with your signing secret, compare it in constant time, and refuse a `t` older than 5 minutes.',
    '',
    '## 5. Answer',
    '',
    'Answer 2xx within 10 seconds. No answer, 408, 425, 429 and 5xx are tried again, 8 attempts in all, from 30 seconds to 6 hours apart. Any other answer ends the delivery.',
    'At most 4 requests to you run at the same time.',
    'A 429 with `Retry-After` pauses every delivery to you until that time and uses no attempt.',
    'The same `Lw-Delivery` can come twice: keep it and count it once.',
    '',
  ];
  return lines.join('\n');
}
