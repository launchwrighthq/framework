import { describe, expect, it } from 'vitest';
import { mailChatText, watchDownText, watchUpText } from '../../../../src/status/services/edge-text.mts';
import type { MailPost } from '../../../../src/status/services/wire.mts';

const TELEGRAM_LIMIT = 4096;
const post = (over: Partial<MailPost> = {}): MailPost => ({
  from: 'billing@vast.ai',
  to: 'alerts@example.com',
  subject: 'Payment failed',
  text: 'Your card was declined.',
  date: '2026-12-15T16:10:00.000Z',
  messageId: '<m1@vast.ai>',
  ...over,
});

describe('watchDownText', () => {
  it('lays out the watch alert in sections: the critical head and bold title, the fact, the Worker line', () => {
    expect(watchDownText('status.example.com', 3).split('\n')).toEqual([
      '🔴 <b>CRITICAL</b>  #statusapp',
      '<b>The status app is down</b>',
      '',
      'No answer from status.example.com on GET /health for 3 min.',
      '',
      '<i>Sent by the edge Worker.</i>',
    ]);
  });
});

describe('watchUpText', () => {
  it('lays out the recovery with the resolved head and the time it was down', () => {
    expect(watchUpText('status.example.com', 7).split('\n')).toEqual([
      '✅ <b>RESOLVED</b>  #statusapp',
      '<b>The status app is up</b>',
      '',
      'status.example.com answers GET /health again. It was down for 7 min.',
      '',
      '<i>Sent by the edge Worker.</i>',
    ]);
  });
});

describe('mailChatText', () => {
  it('escapes the subject, the sender and the body of the mail', () => {
    expect(mailChatText(post({ subject: '<b>Pay</b> & co', from: '"Billing" <billing@vast.ai>', text: 'a < b & "c"' })).split('\n')).toEqual([
      '🟠 <b>WARNING</b>  #mail',
      '<b>&lt;b&gt;Pay&lt;/b&gt; &amp; co</b>',
      'From &quot;Billing&quot; &lt;billing@vast.ai&gt;',
      '',
      '<blockquote expandable>a &lt; b &amp; &quot;c&quot;</blockquote>',
      '',
      '<i>Sent by the edge Worker: the status app did not take this mail.</i>',
    ]);
  });

  it('cuts a body that escapes past the Telegram limit and closes the quote', () => {
    // 1500 characters is the body cap of the Worker; each `<` escapes to 4 characters.
    const text = mailChatText(post({ text: '<'.repeat(1500) }));
    expect(text.length).toBeLessThanOrEqual(TELEGRAM_LIMIT);
    expect(text).toMatch(/(&lt;)+\.\.\.<\/blockquote>\n\n<i>Sent by the edge Worker: the status app did not take this mail\.<\/i>$/);
  });

  it('leaves the quote out of a mail with an empty body', () => {
    expect(mailChatText(post({ subject: '', text: ' ' })).split('\n').slice(1)).toEqual(['<b>(no subject)</b>', 'From billing@vast.ai', '', '<i>Sent by the edge Worker: the status app did not take this mail.</i>']);
  });
});
