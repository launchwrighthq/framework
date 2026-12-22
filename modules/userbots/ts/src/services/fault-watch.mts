// What Telegram said about the account during a call. A callback can catch an error or wrap it, and
// the account must still rest or leave the pool.
import { TelegramCallError, type TelegramLink } from '@launchwrighthq/telegram/mtproto';
import { accountFault } from './errors.mts';

/** A chain of causes can hold a loop. */
const CAUSES_MAX = 10;

export class FaultWatch {
  /** Telegram answered a request, also with a refusal, so the session works. */
  answered = false;
  private ended: TelegramCallError | undefined;
  private silent: TelegramCallError | undefined;

  /** A flood, a dead session or a ban. Else the last request, when Telegram gave it no answer. */
  get fault(): TelegramCallError | undefined {
    return this.ended ?? this.silent;
  }

  /** `link` under this watch. After a flood or a dead session it sends no more requests. */
  over(link: TelegramLink): TelegramLink {
    return {
      invoke: async <T,>(method: string, params?: Record<string, unknown>): Promise<T> => {
        if (this.ended !== undefined) throw this.ended;
        try {
          const answer = await link.invoke<T>(method, params);
          this.answered = true;
          this.silent = undefined;
          return answer;
        } catch (err) {
          if (err instanceof TelegramCallError) this.note(err);
          throw err;
        }
      },
      save: () => link.save(),
      close: () => link.close(),
    };
  }

  /** The fault behind `err`, when `err` is the fault or an error that a callback wrapped around it. Else `err`. */
  behind(err: unknown): unknown {
    let at = err;
    for (let i = 0; i < CAUSES_MAX && at instanceof Error; i += 1) {
      if (at === this.fault) return at;
      at = at.cause;
    }
    return err;
  }

  private note(err: TelegramCallError): void {
    const kind = accountFault(err)?.kind;
    if (kind === 'no_answer') {
      this.silent = err;
      return;
    }
    this.answered = true;
    this.silent = undefined;
    // Of two requests at once, a dead session says more than a flood.
    if (kind !== undefined && (this.ended === undefined || kind !== 'rest')) this.ended = err;
  }
}
