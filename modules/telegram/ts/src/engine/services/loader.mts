// A working-indicator loader: it shows a working message, re-edits it on
// a cadence to animate, backs off to a retry_after when a frame edit hits one, and settles the
// message to the result of `work`. A `key` dedupes an in-flight loader, so a second call with a
// live key starts no second loader. The animation edits go direct, so a retry_after surfaces
// instead of blocking in the sender; the first send and the final settle keep the rate gate.
import { type Clock as KernelClock, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import type { TgContext } from './context.mts';
import { TelegramApiError } from './errors.mts';

/** The part of the kernel clock the loader uses for its cadence. */
export type LoaderClock = Pick<KernelClock, 'now' | 'sleep'>;

/** The default animation frames. Plain text, so no client renders a broken glyph. */
export const WORKING_FRAMES = ['Working.', 'Working..', 'Working...'] as const;
export const DEFAULT_CADENCE_MS = 1500;
const DEFAULT_FLOOD_CAP_MS = 60_000;

export interface LoaderOptions<T> {
  /** The async work. The message settles to its result. */
  work: () => Promise<T>;
  /** The dedupe key. A second loader with a live key returns the first, with no second message. */
  key?: string;
  /** The animation frames, cycled on the cadence. Default `WORKING_FRAMES`. */
  frames?: readonly string[];
  /** The ms between animation edits. Default config `telegram.loader.cadenceMs` (1500). */
  cadenceMs?: number;
  /** The final message from the result. Default `String(result)`. */
  settle?: (result: T) => string;
  /** The clock that drives the cadence. Default the system clock. */
  clock?: LoaderClock;
  /** The cap in ms on a honored retry_after. Default config `telegram.transport.floodCapSec` (60 s). */
  floodCapMs?: number;
}

/**
 * The cadence of the next frame. A retry_after widens it to that wait (never below the base),
 * capped at `floodCapMs`. Without a retry_after it stays the base cadence.
 */
export function nextCadence(baseMs: number, retryAfterMs: number | undefined, floodCapMs: number): number {
  if (retryAfterMs === undefined) return baseMs;
  return Math.min(Math.max(retryAfterMs, baseMs), floodCapMs);
}

// The in-flight loaders of this process, by bot, chat and key. A per-replica cache: a restart
// clears it, and a tap that lands on another replica starts its own loader.
const inFlight = new Map<string, Promise<unknown>>();

/**
 * Shows a working message for `work`, animates it, and settles it to the result. With a `key`, a
 * second call while the first runs returns the first and starts no second loader.
 */
export function loader<T>(ctx: TgContext, opts: LoaderOptions<T>): Promise<T> {
  const chatId = ctx.chatId;
  if (chatId === undefined) throw new LaunchwrightError('telegram.loader.no_chat', 'A loader needs a chat to post to.', { context: { op: 'loader' } });
  const dedupeKey = opts.key !== undefined ? `${ctx.bot.id}:${chatId}:${opts.key}` : undefined;
  if (dedupeKey) {
    const live = inFlight.get(dedupeKey);
    if (live) return live as Promise<T>;
  }
  const run = drive(ctx, chatId, opts);
  if (dedupeKey) {
    inFlight.set(dedupeKey, run);
    void run
      .catch((error) => {
        ctx.log?.debug('telegram.loader.cleanup', { error: String(error) });
      })
      .finally(() => inFlight.delete(dedupeKey));
  }
  return run;
}

async function drive<T>(ctx: TgContext, chatId: number, opts: LoaderOptions<T>): Promise<T> {
  const frames = opts.frames ?? WORKING_FRAMES;
  const clock = opts.clock ?? systemClock;
  const base = opts.cadenceMs ?? ctx.times.loaderCadenceMs ?? DEFAULT_CADENCE_MS;
  const floodCapMs = opts.floodCapMs ?? ctx.times.loaderFloodCapMs ?? DEFAULT_FLOOD_CAP_MS;
  const sent = await ctx.reply(frames[0] ?? 'Working.');
  const messageId = sent.message_id;
  let done = false;
  const animate = (async () => {
    let frame = 1;
    let wait = base;
    while (!done) {
      await clock.sleep(wait);
      if (done) break;
      const step = await editFrame(ctx, chatId, messageId, frames[frame % frames.length] ?? '');
      if (step.stop) break;
      frame += 1;
      wait = nextCadence(base, step.retryAfterMs, floodCapMs);
    }
  })();
  try {
    const result = await opts.work();
    done = true;
    void animate.catch((error) => {
      ctx.log?.debug('telegram.loader.animate', { error: String(error) });
    });
    await ctx.edit((opts.settle ?? defaultSettle)(result), { messageId });
    return result;
  } catch (error) {
    done = true;
    void animate.catch((error) => {
      ctx.log?.debug('telegram.loader.animate', { error: String(error) });
    });
    await ctx.edit(ctx.t('telegram.loader.failed'), { messageId }).catch((editError) => {
      ctx.log?.debug('telegram.loader.settle', { error: String(editError) });
    });
    throw error;
  }
}

function defaultSettle(result: unknown): string {
  return typeof result === 'string' ? result : String(result);
}

/**
 * Edits one animation frame direct, so a retry_after surfaces instead of blocking in the sender.
 * Returns the retry_after in ms when Telegram gave one. A not-modified answer is no error; another
 * Bot API error stops the animation but not the work.
 */
async function editFrame(ctx: TgContext, chatId: number, messageId: number, text: string): Promise<{ retryAfterMs?: number; stop?: boolean }> {
  try {
    await ctx.api.editMessageText(chatId, messageId, text);
    return {};
  } catch (error) {
    if (error instanceof TelegramApiError) {
      if (error.retryAfterMs !== undefined) return { retryAfterMs: error.retryAfterMs };
      if (error.reason === 'not_modified') return {};
      ctx.log?.debug('telegram.loader.frame_failed', { reason: error.reason });
      return { stop: true };
    }
    throw error;
  }
}
