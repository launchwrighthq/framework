// Keyboard builders. A button spec is data; `inlineKeyboard` turns the action buttons into
// `callback_data` through the callback codec, so a long payload becomes a hash ref.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { CallbackArg } from './callback.mts';
import type { InlineKeyboardButton, InlineKeyboardMarkup, KeyboardButton, ReplyKeyboardMarkup } from './types.mts';

export type ButtonSpec =
  | { text: string; action: string; args?: readonly CallbackArg[] }
  | { text: string; url: string }
  | { text: string; webApp: string }
  | { text: string; switchInline: string; currentChat?: boolean }
  | { text: string; pay: true }
  | { text: string; copy: string };

export const button = {
  /** A callback button. `route` is `<namespace>:<action>`. */
  action: (text: string, route: string, ...args: CallbackArg[]): ButtonSpec => ({ text, action: route, args }),
  url: (text: string, url: string): ButtonSpec => ({ text, url }),
  /** Opens a Mini App. */
  webApp: (text: string, url: string): ButtonSpec => ({ text, webApp: url }),
  switchInline: (text: string, query: string, currentChat = false): ButtonSpec => ({ text, switchInline: query, currentChat }),
  /** The pay button of an invoice message. It must be the first button. */
  pay: (text: string): ButtonSpec => ({ text, pay: true }),
  copy: (text: string, value: string): ButtonSpec => ({ text, copy: value }),
};

/** Splits buttons into rows of `perRow`. */
export function rows<T>(buttons: readonly T[], perRow: number): T[][] {
  if (!Number.isInteger(perRow) || perRow < 1) throw new LaunchwrightError('telegram.keyboard.invalid', 'perRow must be a positive integer.');
  const out: T[][] = [];
  for (let i = 0; i < buttons.length; i += perRow) out.push(buttons.slice(i, i + perRow));
  return out;
}

/**
 * A pager row: previous, `page/pages`, next. Pages count from 1. The page button repeats the
 * current page, so a tap only refreshes. `args` go before the page number.
 */
export function pager(route: string, page: number, pages: number, args: readonly CallbackArg[] = []): ButtonSpec[] {
  if (pages <= 1) return [];
  const row: ButtonSpec[] = [];
  row.push(page > 1 ? button.action('‹', route, ...args, page - 1) : button.action(' ', route, ...args, page));
  row.push(button.action(`${page}/${pages}`, route, ...args, page));
  row.push(page < pages ? button.action('›', route, ...args, page + 1) : button.action(' ', route, ...args, page));
  return row;
}

export type EncodeAction = (route: string, args: readonly CallbackArg[]) => Promise<string>;

async function toButton(spec: ButtonSpec, encode: EncodeAction): Promise<InlineKeyboardButton> {
  if (spec.text === '') throw new LaunchwrightError('telegram.keyboard.invalid', 'A button needs a text.');
  if ('action' in spec) return { text: spec.text, callback_data: await encode(spec.action, spec.args ?? []) };
  if ('url' in spec) return { text: spec.text, url: spec.url };
  if ('webApp' in spec) return { text: spec.text, web_app: { url: spec.webApp } };
  if ('switchInline' in spec) {
    return spec.currentChat ? { text: spec.text, switch_inline_query_current_chat: spec.switchInline } : { text: spec.text, switch_inline_query: spec.switchInline };
  }
  if ('pay' in spec) return { text: spec.text, pay: true };
  return { text: spec.text, copy_text: { text: spec.copy } };
}

/** Builds an inline keyboard. Action buttons go through `encode` (the callback codec). */
export async function inlineKeyboard(spec: readonly (readonly ButtonSpec[])[], encode: EncodeAction): Promise<InlineKeyboardMarkup> {
  const inline_keyboard: InlineKeyboardButton[][] = [];
  for (const row of spec) {
    if (row.length === 0) continue;
    inline_keyboard.push(await Promise.all(row.map((b) => toButton(b, encode))));
  }
  return { inline_keyboard };
}

/** A reply keyboard. A string is a plain text button. */
export function replyKeyboard(spec: readonly (readonly (string | KeyboardButton)[])[], opts: Omit<ReplyKeyboardMarkup, 'keyboard'> = { resize_keyboard: true }): ReplyKeyboardMarkup {
  return { keyboard: spec.map((row) => row.map((b) => (typeof b === 'string' ? { text: b } : b))), ...opts };
}

export const removeKeyboard = { remove_keyboard: true } as const;
