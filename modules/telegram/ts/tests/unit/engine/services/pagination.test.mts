// Stateless pagination: `paginate` is a pure slice, and a page tap edits
// the same message to the next page through the router. The page lives in the callback data.
import { describe, expect, it } from 'vitest';
import { defineFeature } from '../../../../src/engine/services/feature.mts';
import { mountPager, paginate } from '../../../../src/engine/services/pagination.mts';
import { makeUpdate, TEST_USER } from '../../../../src/testing/index.mts';
import { BOT_A, harness } from '../../../support/harness.mts';

type Keyboard = Array<Array<{ text: string; callback_data: string }>>;
const ITEMS = Array.from({ length: 7 }, (_, i) => `row ${i + 1}`);

const pager = mountPager<string>({ route: 'list:page', perPage: 3, load: () => ITEMS, render: (s) => s.items.join('\n') });
const browse = defineFeature({ name: 'browse', commands: { list: (ctx) => pager.open(ctx) }, actions: pager.actions });

/** The callback data of the button with this text in the last message or edit. */
function dataOf(h: ReturnType<typeof harness>, text: string): string {
  const last = [...h.api.calls].reverse().find((c) => (c.method === 'sendMessage' || c.method === 'editMessageText') && c.params.reply_markup !== undefined);
  const keyboard = ((last?.params.reply_markup as { inline_keyboard?: Keyboard })?.inline_keyboard ?? []) as Keyboard;
  const found = keyboard.flat().find((b) => b.text === text);
  if (!found) throw new Error(`no button "${text}"`);
  return found.callback_data;
}

async function boot() {
  const h = harness({ features: [browse] });
  const bot = (await h.registry.get(BOT_A.id))!;
  await h.runtime.process(bot, makeUpdate.command('list'));
  return { h, bot };
}

function tap(h: ReturnType<typeof harness>, bot: Awaited<ReturnType<typeof h.registry.get>>, data: string): Promise<void> {
  return h.runtime.process(bot!, makeUpdate.callback(data, { messageId: 1001, from: TEST_USER }));
}

describe('paginate', () => {
  it('slices the items for a one-based page', () => {
    expect(paginate(ITEMS, 2, 3)).toMatchObject({ items: ['row 4', 'row 5', 'row 6'], page: 2, pages: 3, total: 7 });
  });

  it('clamps a page past the last page', () => {
    expect(paginate(ITEMS, 99, 3)).toMatchObject({ items: ['row 7'], page: 3, pages: 3 });
  });

  it('clamps a page below the first page', () => {
    expect(paginate(ITEMS, 0, 3)).toMatchObject({ items: ['row 1', 'row 2', 'row 3'], page: 1 });
  });

  it('refuses a perPage below one', () => {
    expect(() => paginate(ITEMS, 1, 0)).toThrow(/positive integer/);
  });
});

describe('mountPager (through the router)', () => {
  it('sends and edits each page with its parse mode', async () => {
    const bold = mountPager<string>({ route: 'bold:page', perPage: 3, load: () => ITEMS, render: (s) => `<b>${s.page}</b>`, parseMode: 'HTML' });
    const h = harness({ features: [defineFeature({ name: 'bold', commands: { list: (ctx) => bold.open(ctx) }, actions: bold.actions })] });
    const bot = (await h.registry.get(BOT_A.id))!;
    await h.runtime.process(bot, makeUpdate.command('list'));
    expect(h.api.callsOf('sendMessage').at(-1)).toMatchObject({ text: '<b>1</b>', parse_mode: 'HTML' });
    await tap(h, bot, dataOf(h, '›'));
    expect(h.api.callsOf('editMessageText').at(-1)).toMatchObject({ text: '<b>2</b>', parse_mode: 'HTML' });
  });

  it('sends the first page for the open call', async () => {
    const { h } = await boot();
    expect(h.api.callsOf('sendMessage').at(-1)).toMatchObject({ text: 'row 1\nrow 2\nrow 3' });
  });

  it('edits the message in place on a next tap', async () => {
    const { h, bot } = await boot();
    const sends = h.api.callsOf('sendMessage').length;
    await tap(h, bot, dataOf(h, '›'));
    expect(h.api.callsOf('editMessageText').at(-1)).toMatchObject({ message_id: 1001, text: 'row 4\nrow 5\nrow 6' });
    expect(h.api.callsOf('sendMessage').length).toBe(sends);
  });

  it('shows the previous page on a back tap', async () => {
    const { h, bot } = await boot();
    await tap(h, bot, dataOf(h, '›'));
    await tap(h, bot, dataOf(h, '‹'));
    expect(h.api.callsOf('editMessageText').at(-1)).toMatchObject({ text: 'row 1\nrow 2\nrow 3' });
  });
});
