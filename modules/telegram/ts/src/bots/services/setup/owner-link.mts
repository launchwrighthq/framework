// The connection of an owner account during a setup: a closed list of requests, a short flood wait
// that is slept, and a gap between two messages to BotFather.
import { type Clock, LaunchwrightError } from '@launchwrighthq/kernel';
import { allowOnly, TelegramCallError, type TelegramLink, type TelegramObject } from '../../../mtproto/index.mts';
import { redactToken } from '../../../engine/services/errors.mts';

/** The request classes that a setup may send. */
export const SETUP_METHODS: readonly string[] = [
  'contacts.ResolveUsername',
  'messages.GetHistory',
  'messages.SendMessage',
  'messages.SendMedia',
  'messages.GetBotCallbackAnswer',
  'upload.SaveFilePart',
  'upload.SaveBigFilePart',
  'bots.GetPreviewMedias',
  'bots.AddPreviewMedia',
  'bots.DeletePreviewMedia',
];

/** A longer flood wait stops the run. */
export const FLOOD_WAIT_LIMIT_S = 60;
/** BotFather answers "too many attempts" to messages without a gap. */
export const GAP_MS = { min: 2_000, max: 6_000 } as const;

/** A setup step that cannot go on. The message holds the words of BotFather without a token. */
export class SetupStop extends LaunchwrightError {
  /** The wait that BotFather asks for, in seconds. */
  readonly seconds: number | undefined;

  constructor(code: 'telegram.setup.reply' | 'telegram.setup.silent' | 'telegram.setup.flood' | 'telegram.setup.file' | 'telegram.setup.owner', message: string, opts: { seconds?: number; cause?: unknown } = {}) {
    super(code, redactToken(message), opts.cause === undefined ? {} : { cause: opts.cause });
    this.seconds = opts.seconds;
  }
}

export interface SetupTime {
  clock: Clock;
  /** A number from 0 to 1. */
  random(): number;
}

export class OwnerLink {
  private readonly link: TelegramLink;
  private readonly time: SetupTime;
  private readonly say: (line: string) => void;
  private acted = false;

  constructor(link: TelegramLink, time: SetupTime, say: (line: string) => void) {
    this.link = allowOnly(link, SETUP_METHODS);
    this.time = time;
    this.say = say;
  }

  get clock(): Clock {
    return this.time.clock;
  }

  /** Sends one request. A flood wait of 60 s or less is slept, and a longer one throws. */
  async ask<T = TelegramObject>(method: string, params: Record<string, unknown>): Promise<T> {
    for (;;) {
      try {
        return await this.link.invoke<T>(method, params);
      } catch (err) {
        if (!(err instanceof TelegramCallError) || err.telegram !== 'FLOOD_WAIT') throw err;
        const seconds = err.seconds ?? Number.POSITIVE_INFINITY;
        if (seconds > FLOOD_WAIT_LIMIT_S) {
          throw new SetupStop('telegram.setup.flood', `Telegram asks for a wait of ${err.seconds ?? 'unknown'} s after ${method}. The limit of a run is ${FLOOD_WAIT_LIMIT_S} s.`, { seconds, cause: err });
        }
        this.say(`Telegram asks for a wait of ${seconds} s after ${method}: waiting`);
        await this.time.clock.sleep(seconds * 1000);
      }
    }
  }

  /** Waits 2 to 6 s before every act but the first one. */
  async gap(): Promise<void> {
    if (this.acted) await this.time.clock.sleep(Math.round(GAP_MS.min + this.time.random() * (GAP_MS.max - GAP_MS.min)));
    this.acted = true;
  }

  /** A user or a bot by its username, with its access hash. */
  async resolve(username: string): Promise<{ id: bigint; accessHash: bigint }> {
    const { users } = await this.ask<{ users: Array<{ id: bigint; accessHash?: bigint; username?: string }> }>('contacts.ResolveUsername', { username });
    const user = users.find((u) => u.username?.toLowerCase() === username.toLowerCase());
    if (user?.accessHash === undefined) throw new SetupStop('telegram.setup.owner', `Telegram gives no bot for @${username}.`);
    return { id: user.id, accessHash: user.accessHash };
  }
}
