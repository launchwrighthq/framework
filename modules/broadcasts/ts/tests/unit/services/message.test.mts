// The notify type of a campaign row: what each channel gets of the picture of a message.
import { describe, expect, it } from 'vitest';
import { messageNotification, type MessagePayload } from '../../../src/index.mts';

const IMAGE = 'https://cdn.example.com/a.png';
const payload: MessagePayload = { campaignId: 'c1', group: null, message: { text: 'Hello', image: IMAGE } };
const ctx = { locale: 'en', userId: 'u1', track: (url: string) => url } as never;

const render = (channel: string, p: MessagePayload) => messageNotification(['telegram', 'in-app']).channels[channel]?.(p as never, ctx);

describe('messageNotification', () => {
  it('sends the picture as a photo on telegram and keeps it in the data of every channel', () => {
    expect(render('telegram', payload)).toEqual({ text: 'Hello', media: { kind: 'photo', url: IMAGE }, data: { campaignId: 'c1', image: IMAGE } });
    expect(render('in-app', payload)).toEqual({ text: 'Hello', data: { campaignId: 'c1', image: IMAGE } });
  });

  it('gives no media for a message without a picture', () => {
    expect(render('telegram', { ...payload, message: { text: 'Hello' } })).toEqual({ text: 'Hello', data: { campaignId: 'c1' } });
  });
});
