// The deep-link builder: a `startapp`-first launch link. Telegram Desktop
// does not fire an inline `web_app` button, so a project opens a Mini App with a `t.me` link that
// carries the payload in `startapp`. The link works in every chat type.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { type ButtonSpec, button } from '../engine/services/keyboard.mts';
import { STARTAPP_MAX_LENGTH } from '../miniapp/services/startapp.mts';

// Telegram allows these characters in a `startapp` value. The codec of the miniapp module writes
// only these, so a pre-formed payload passes the same check.
const ALLOWED = /^[A-Za-z0-9_-]*$/;
// A referral segment: no `_`, so the split on the first `_` is unambiguous.
const SEGMENT = /^[A-Za-z0-9-]+$/;

export interface StartappLinkOptions {
  /** The bot username, with or without a leading `@`. */
  bot: string;
  /** The Mini App short name. Omit for the bot's main Mini App. */
  app?: string;
  /** The `startapp` payload. At most 512 characters of A-Z a-z 0-9 _ -. Default empty. */
  payload?: string;
}

/** Throws `telegram.deeplink.invalid` for an empty bot name or a payload outside the allowed form. */
function check(bot: string, payload: string): void {
  if (bot === '') throw new LaunchwrightError('telegram.deeplink.invalid', 'A deep link needs a bot username.');
  if (payload.length > STARTAPP_MAX_LENGTH || !ALLOWED.test(payload)) {
    throw new LaunchwrightError('telegram.deeplink.invalid', `A startapp payload is at most ${STARTAPP_MAX_LENGTH} characters of A-Z a-z 0-9 _ -.`, {
      context: { length: payload.length, max: STARTAPP_MAX_LENGTH },
    });
  }
}

/**
 * A `startapp` launch link: `https://t.me/<bot>/<app>?startapp=<payload>`, or
 * `https://t.me/<bot>?startapp=<payload>` for the main Mini App.
 */
export function startappLink(opts: StartappLinkOptions): string {
  const bot = opts.bot.replace(/^@/, '');
  const payload = opts.payload ?? '';
  check(bot, payload);
  const base = `https://t.me/${bot}${opts.app ? `/${opts.app}` : ''}`;
  return `${base}?${new URLSearchParams({ startapp: payload }).toString()}`;
}

/** A URL button that opens the Mini App through the deep link. Telegram Desktop fires it. */
export function startappButton(text: string, opts: StartappLinkOptions): ButtonSpec {
  return button.url(text, startappLink(opts));
}

/** A referral payload: the source and the code, joined as `source_code`. */
export interface Referral {
  /** The first segment, for example a channel or a campaign. */
  source: string;
  /** The second segment, for example a user id or a code. */
  code: string;
}

/** Builds a `source_code` referral payload. Each segment is A-Z a-z 0-9 - only (no `_`). */
export function referralPayload(ref: Referral): string {
  if (!SEGMENT.test(ref.source) || !SEGMENT.test(ref.code)) {
    throw new LaunchwrightError('telegram.deeplink.invalid', 'A referral segment is A-Z a-z 0-9 - only, and cannot be empty.', { context: { source: ref.source, code: ref.code } });
  }
  return `${ref.source}_${ref.code}`;
}

/** Parses a `source_code` referral payload. Returns undefined when the value is not that shape. */
export function parseReferral(payload: string): Referral | undefined {
  const at = payload.indexOf('_');
  if (at <= 0 || at >= payload.length - 1) return undefined;
  const source = payload.slice(0, at);
  const code = payload.slice(at + 1);
  return SEGMENT.test(source) && SEGMENT.test(code) ? { source, code } : undefined;
}
