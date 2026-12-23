// A confirm dialog: a yes and a no button, where the yes tap runs one
// feature action and the no tap runs another. The dialog token lives in the state store under
// `confirm:<id>`, never in the button, so a client cannot forge or replay a decision. The first tap
// spends the token; a later tap, or a tap after the TTL, finds it gone and answers a notice.
import { randomBytes } from 'node:crypto';
import type { TgContext } from './context.mts';
import { defineFeature, type FeatureDef } from './feature.mts';
import { button } from './keyboard.mts';
import type { ParseMode } from './types.mts';

/** The default lifetime of a confirm dialog: ten minutes. */
export const CONFIRM_TTL_MS = 10 * 60_000;

/** The built-in no target. `confirmFeature` owns it: it spends the token and clears the dialog. */
export const CONFIRM_DISMISS = 'confirm:dismiss';

export interface ConfirmOptions {
  /** The question text. */
  text: string;
  /** The parse mode of `text`. The caller escapes the values in it. Default: plain text. */
  parseMode?: ParseMode;
  /** The feature action route a yes tap runs, as `<namespace>:<action>`. */
  onYes: string;
  /** The feature action route a no tap runs. Default `CONFIRM_DISMISS`. */
  onNo?: string;
  /** The data the handler reads with `takeConfirm`. */
  data?: unknown;
  /** The yes button label. Default `telegram.confirm.yes`. */
  yesLabel?: string;
  /** The no button label. Default `telegram.confirm.no`. */
  noLabel?: string;
  /** The lifetime in ms. Default config `telegram.confirm.ttlMs`, else `CONFIRM_TTL_MS`. */
  ttlMs?: number;
  /** Edit the tapped message instead of sending a new one. */
  edit?: boolean;
}

/** The value stored under a confirm token. */
interface ConfirmEntry {
  data: unknown;
}

/** The state-store key of a confirm id. */
export function confirmKey(id: string): string {
  return `confirm:${id}`;
}

/** A fresh confirm id: 16 lower case hex characters. */
export function newConfirmId(): string {
  return randomBytes(8).toString('hex');
}

/**
 * Renders a confirm dialog and stores its token. Returns the confirm id. The yes button taps
 * `onYes`, the no button taps `onNo` (default `CONFIRM_DISMISS`); each carries only the id. The
 * handler of the tapped action calls `takeConfirm` to spend the token and read the data.
 */
export async function confirm(ctx: TgContext, opts: ConfirmOptions): Promise<string> {
  const id = newConfirmId();
  const entry: ConfirmEntry = { data: opts.data ?? null };
  await ctx.offers.set(confirmKey(id), entry, { ttlMs: opts.ttlMs ?? ctx.times.confirmTtlMs ?? CONFIRM_TTL_MS });
  const keyboard = [
    [
      button.action(opts.yesLabel ?? ctx.t('telegram.confirm.yes'), opts.onYes, id),
      button.action(opts.noLabel ?? ctx.t('telegram.confirm.no'), opts.onNo ?? CONFIRM_DISMISS, id),
    ],
  ];
  const extra = { keyboard, ...(opts.parseMode ? { parse_mode: opts.parseMode } : {}) };
  if (opts.edit) await ctx.edit(opts.text, extra);
  else await ctx.reply(opts.text, extra);
  return id;
}

/** The result of `takeConfirm`: whether the token was live, and the data the dialog carried. */
export interface ConfirmTake<T> {
  ok: boolean;
  data?: T;
}

/**
 * Spends the confirm token of the tapped button and returns its data. The handler of a confirm
 * target calls this first. When the token is gone (spent, expired or never set), it answers the
 * `telegram.confirm.gone` notice and returns `{ ok: false }`, so the handler stops.
 */
export async function takeConfirm<T = unknown>(ctx: TgContext): Promise<ConfirmTake<T>> {
  const id = ctx.callback?.args[0];
  const entry = typeof id === 'string' ? await ctx.offers.take<ConfirmEntry>(confirmKey(id)) : undefined;
  if (!entry) {
    await ctx.answer(ctx.t('telegram.confirm.gone'));
    return { ok: false };
  }
  return { ok: true, data: entry.data as T };
}

export interface ConfirmFeatureOptions {
  /** The message the no button shows. Default `telegram.confirm.dismissed`. */
  dismissText?: string;
}

/**
 * The feature that owns the default no target `CONFIRM_DISMISS`. A project registers it once beside
 * its own features, so a confirm dialog without an `onNo` has a working no button.
 */
export function confirmFeature(opts: ConfirmFeatureOptions = {}): FeatureDef {
  return defineFeature({
    name: 'telegram-confirm',
    actions: {
      [CONFIRM_DISMISS]: async (ctx) => {
        const taken = await takeConfirm(ctx);
        if (!taken.ok) return;
        await ctx.edit(opts.dismissText ?? ctx.t('telegram.confirm.dismissed'));
      },
    },
  });
}
