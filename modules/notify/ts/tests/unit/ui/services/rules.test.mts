import { describe, expect, it } from 'vitest';
import { badgeText, reportOpened, requestWriteAccess, shouldAskPush } from '../../../../src/ui/index.mts';

const DAY = 86_400_000;

describe('badgeText', () => {
  it('gives the count up to 99 and 99+ above', () => {
    expect([0, 1, 99, 100].map(badgeText)).toEqual(['', '1', '99', '99+']);
  });
});

describe('shouldAskPush', () => {
  it('asks after the launch count and again after the retry days', () => {
    expect(shouldAskPush('default', { sessions: 0 }, 0)).toBe(false);
    expect(shouldAskPush('default', { sessions: 1 }, 0)).toBe(true);
    expect(shouldAskPush('default', { sessions: 5, dismissedAt: 0 }, 29 * DAY)).toBe(false);
    expect(shouldAskPush('default', { sessions: 5, dismissedAt: 0 }, 30 * DAY)).toBe(true);
    expect(shouldAskPush('default', { sessions: 2 }, 0, { promptAfterSessions: 3 })).toBe(false);
  });

  it('never asks after the user answered the browser', () => {
    expect(shouldAskPush('denied', { sessions: 9 }, 0)).toBe(false);
    expect(shouldAskPush('granted', { sessions: 9 }, 0)).toBe(false);
  });
});

describe('reportOpened', () => {
  it('sends the open mark once and gives the URL without it', async () => {
    const marks: string[] = [];
    const client = { opened: async (m: string) => void marks.push(m) };
    expect(await reportOpened(client, 'https://app.example.com/cart?id=1&lw_n=nabc#top')).toBe('https://app.example.com/cart?id=1#top');
    expect(marks).toEqual(['nabc']);
    expect(await reportOpened(client, 'https://app.example.com/cart')).toBeNull();
  });
});

describe('requestWriteAccess', () => {
  it('gives the answer of Telegram, and false without the method', async () => {
    expect(await requestWriteAccess({ requestWriteAccess: (cb) => cb(false) })).toBe(false);
    expect(await requestWriteAccess({})).toBe(false);
    expect(await requestWriteAccess(undefined)).toBe(false);
  });
});
