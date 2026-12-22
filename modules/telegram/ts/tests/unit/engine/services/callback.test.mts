// A callback payload over 64 bytes is stored by reference, never truncated.
import { describe, expect, it } from 'vitest';
import { FakeSessionStore } from '../../../../src/drivers/session/fake.mts';
import { byteLength, CALLBACK_MAX_BYTES, CallbackCodec, packCallback, unpackCallback } from '../../../../src/engine/services/callback.mts';
import { button, inlineKeyboard, pager } from '../../../../src/engine/services/keyboard.mts';

const BOT = 111111;

describe('callback codec', () => {
  it('keeps a payload of 64 bytes or less inline', async () => {
    const store = new FakeSessionStore();
    const codec = new CallbackCodec(() => store);
    const data = await codec.encode(BOT, 'shop:buy', ['sku_42', 3]);
    expect(data).toBe('shop:buy:sku_42:3');
    expect(store.calls.filter((c) => c.op === 'set')).toHaveLength(0);
    expect(await codec.decode(BOT, data)).toEqual({ route: 'shop:buy', args: ['sku_42', '3'] });
  });

  it('stores a payload over 64 bytes under a hash ref and gives back every byte', async () => {
    const store = new FakeSessionStore();
    const codec = new CallbackCodec(() => store);
    const long = 'é'.repeat(40) + ':with:colons%and%percent';
    const data = await codec.encode(BOT, 'pick:item', [long, 'tail']);
    expect(byteLength(data)).toBeLessThanOrEqual(CALLBACK_MAX_BYTES);
    expect(data.startsWith('#')).toBe(true);
    expect(byteLength(packCallback('pick:item', [long, 'tail']))).toBeGreaterThan(64);
    const back = await codec.decode(BOT, data);
    expect(back).toEqual({ route: 'pick:item', args: [long, 'tail'] });
  });

  it('counts bytes, not characters: 64 characters of Cyrillic go by ref', async () => {
    const store = new FakeSessionStore();
    const codec = new CallbackCodec(() => store);
    const args = ['д'.repeat(31)];
    const inline = packCallback('a:b', args);
    expect(inline.length).toBeLessThanOrEqual(64);
    expect(byteLength(inline)).toBeGreaterThan(64);
    const data = await codec.encode(BOT, 'a:b', args);
    expect(data.startsWith('#')).toBe(true);
    expect(await codec.decode(BOT, data)).toEqual({ route: 'a:b', args });
  });

  it('gives the same ref for the same payload, and refs of two bots differ', async () => {
    const store = new FakeSessionStore();
    const codec = new CallbackCodec(() => store);
    const args = ['x'.repeat(80)];
    expect(await codec.encode(BOT, 'a:b', args)).toBe(await codec.encode(BOT, 'a:b', args));
    expect(await codec.encode(BOT, 'a:b', args)).not.toBe(await codec.encode(222222, 'a:b', args));
  });

  it('reads an expired or unknown ref as null, never as a cut payload', async () => {
    let now = 1_000_000;
    const store = new FakeSessionStore({}, { now: () => now });
    const codec = new CallbackCodec(() => store, { refTtlMs: 20 });
    const data = await codec.encode(BOT, 'a:b', ['y'.repeat(100)]);
    now += 50;
    expect(await codec.decode(BOT, data)).toBeNull();
    expect(await codec.decode(BOT, '#unknownref')).toBeNull();
  });

  it('refuses a route outside the grammar', async () => {
    const codec = new CallbackCodec(() => new FakeSessionStore());
    await expect(codec.encode(BOT, 'Bad:Route', [])).rejects.toMatchObject({ code: 'telegram.callback.route' });
    expect(unpackCallback('free text')).toBeNull();
  });

  it('builds inline keyboards through the codec, with a pager row', async () => {
    const store = new FakeSessionStore();
    const codec = new CallbackCodec(() => store);
    const markup = await inlineKeyboard(
      [[button.action('Long', 'list:open', 'z'.repeat(70)), button.url('Site', 'https://example.com')], pager('list:page', 2, 5)],
      (route, args) => codec.encode(BOT, route, args),
    );
    const [first, second] = markup.inline_keyboard;
    expect(first?.[0]?.callback_data?.startsWith('#')).toBe(true);
    expect(first?.[1]).toEqual({ text: 'Site', url: 'https://example.com' });
    expect(second?.map((b) => b.callback_data)).toEqual(['list:page:1', 'list:page:2', 'list:page:3']);
  });
});

describe('inlineKeyboard without a codec', () => {
  it('writes the style of a button and the chat kinds of a chosen-chat button', async () => {
    const markup = await inlineKeyboard([[button.styled(button.url('Pay', 'https://example.com'), 'success'), button.switchChosenChat('Share', 'ep 1', { users: true, groups: true })]]);
    expect(markup.inline_keyboard).toEqual([
      [
        { text: 'Pay', url: 'https://example.com', style: 'success' },
        { text: 'Share', switch_inline_query_chosen_chat: { query: 'ep 1', allow_user_chats: true, allow_group_chats: true } },
      ],
    ]);
  });

  it('refuses an action button, which needs the codec', async () => {
    await expect(inlineKeyboard([[button.action('Go', 'core:go')]])).rejects.toMatchObject({ code: 'telegram.keyboard.invalid', context: { route: 'core:go' } });
  });

  it('keeps the style of an action button', async () => {
    const markup = await inlineKeyboard([[{ text: 'Delete', action: 'core:del', style: 'danger' }]], async (route) => route);
    expect(markup.inline_keyboard).toEqual([[{ text: 'Delete', callback_data: 'core:del', style: 'danger' }]]);
  });
});
