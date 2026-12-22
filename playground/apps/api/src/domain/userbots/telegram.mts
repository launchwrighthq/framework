// The Telegram of the playground accounts: in memory, so no page of the playground opens a
// connection to Telegram. The phone numbers are of the UK range for fiction, and every code is 12345.
import { FakeUserbotTelegram } from '@launchwrighthq/userbots/testing';

export const demoTelegram = new FakeUserbotTelegram(
  [
    { phone: '+447700900101', id: '7100001', username: 'demo_reader_one', firstName: 'Reader One' },
    { phone: '+447700900102', id: '7100002', username: 'demo_reader_two', firstName: 'Reader Two' },
    { phone: '+447700900103', id: '7100003', username: 'demo_reader_three', firstName: 'Reader Three' },
    { phone: '+447700900104', id: '7100004', firstName: 'Reader Four' },
    { phone: '+447700900105', id: '7100005', username: 'demo_reader_five', firstName: 'Reader Five', password: 'demo-password', hint: 'demo-password' },
  ],
  [
    { id: '1500000001', kind: 'channel', username: 'playground_news', title: 'Playground News', messages: ['Version 1 is out', 'Version 2 is out'] },
    { id: '1500000002', kind: 'group', username: 'playground_chat', title: 'Playground Chat', messages: ['Hello'] },
    { id: '1500000003', kind: 'bot', username: 'playground_help_bot', title: 'Playground Help' },
  ],
);
