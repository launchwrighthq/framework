// The chat of an owner account with BotFather: send a text, press a button, send a file, and wait for
// the reply that the step expects. BotFather answers a button by an edit of its message as often as
// by a new one.
import { basename } from 'node:path';
import { redactToken } from '../../../engine/services/errors.mts';
import { TelegramCallError, type TelegramObject } from '../../../mtproto/index.mts';
import { type OwnerLink, SetupStop } from './owner-link.mts';
import { sameUsername } from './receipt.mts';
import { randomId, type UploadAs, uploadMedia, type VideoProbe } from './upload.mts';
import { floodSeconds } from './wording.mts';

const BOTFATHER = 'BotFather';
const REPLY_WAIT_MS = 20_000;
const POLL_MS = 1_500;
const HISTORY_LIMIT = 20;
const SHOWN_CHARS = 300;

export interface Reply {
  text: string;
  /** The labels of the buttons under the reply and of the keyboard. */
  buttons: string[];
}

/** One conversation. Each call gives the next reply, or throws `SetupStop` for a reply that `expect` does not match. */
export interface SetupChat {
  send(text: string, expect: RegExp): Promise<Reply>;
  tap(label: string, expect: RegExp): Promise<Reply>;
  upload(path: string, as: UploadAs, expect: RegExp): Promise<Reply>;
}

interface Message extends TelegramObject {
  id: number;
  message: string;
  out?: boolean;
  editDate?: number;
  replyMarkup?: { className: string; rows?: Array<{ buttons: Button[] }> };
}
/** A button of layer 229 has its action in `type`. A button of an older layer has it in its class. */
interface Button {
  className: string;
  text: string;
  data?: Uint8Array;
  type?: { className: string; data?: Uint8Array };
}

type Key = { label: string } & ({ press: 'callback'; msgId: number; data: Uint8Array } | { press: 'text' } | { press: 'other'; what: string });

const buttonsOf = (m: Message): Button[] => (m.replyMarkup?.rows ?? []).flatMap((row) => row.buttons);

function inlineKeys(m: Message | undefined): Key[] {
  if (m?.replyMarkup?.className !== 'ReplyInlineMarkup') return [];
  return buttonsOf(m).map((b) => {
    const { className, data } = b.type ?? b;
    const callback = className === 'InlineButtonTypeCallback' || className === 'KeyboardButtonCallback';
    return callback && data ? { label: b.text, press: 'callback', msgId: m.id, data } : { label: b.text, press: 'other', what: className };
  });
}

/** The keys of the keyboard in force: the newest message that shows or hides one. `history` is newest first. */
function keyboardKeys(history: readonly Message[]): Key[] {
  const last = history.find((m) => !m.out && m.replyMarkup !== undefined && m.replyMarkup.className !== 'ReplyInlineMarkup');
  return last?.replyMarkup?.className === 'ReplyKeyboardMarkup' ? buttonsOf(last).map((b) => ({ label: b.text, press: 'text' })) : [];
}

const keysOf = (history: readonly Message[], m: Message | undefined): Key[] => [...inlineKeys(m), ...keyboardKeys(history)];
const labelsOf = (keys: readonly Key[]): string[] => [...new Set(keys.map((k) => k.label))];

/**
 * The key with the label, else the shortest one that holds it: BotFather puts an emoji before some
 * labels. A username has no case, and it ends its label, so `@acme_bot` never presses `@acme_bot2`.
 */
function pick(keys: readonly Key[], label: string): Key {
  const holds = (k: Key): boolean => (label.includes('@') ? sameUsername(k.label.slice(-label.length), label) : k.label.includes(label));
  const near = keys.filter(holds).sort((a, b) => a.label.length - b.label.length);
  const key = keys.find((k) => k.label === label) ?? near[0];
  if (key === undefined) throw new SetupStop('telegram.setup.reply', `BotFather shows no button "${label}". It shows: ${labelsOf(keys).join(', ') || 'none'}.`);
  return key;
}

/** The messages of BotFather since `before`: each new one, then each one that it edited. Newest first. */
function answersSince(before: readonly Message[], now: readonly Message[]): Message[] {
  const top = before[0]?.id ?? 0;
  const old = new Map(before.map((m) => [m.id, m]));
  const edited = (m: Message): boolean => {
    const was = old.get(m.id);
    return was !== undefined && (was.editDate !== m.editDate || was.message !== m.message);
  };
  const theirs = now.filter((m) => !m.out);
  return [...theirs.filter((m) => m.id > top), ...theirs.filter((m) => m.id <= top && edited(m))];
}

class BotFatherChat implements SetupChat {
  private readonly owner: OwnerLink;
  private readonly peer: TelegramObject;
  private readonly probe: VideoProbe;

  constructor(owner: OwnerLink, peer: TelegramObject, probe: VideoProbe) {
    this.owner = owner;
    this.peer = peer;
    this.probe = probe;
  }

  async send(text: string, expect: RegExp): Promise<Reply> {
    await this.owner.gap();
    return this.sendText(text, expect);
  }

  async tap(label: string, expect: RegExp): Promise<Reply> {
    await this.owner.gap();
    const before = await this.history();
    const key = pick(keysOf(before, before.find((m) => !m.out)), label);
    if (key.press === 'text') return this.sendText(key.label, expect);
    if (key.press === 'other') throw new SetupStop('telegram.setup.reply', `The button "${key.label}" of BotFather is a ${key.what}, which a setup cannot press.`);
    try {
      await this.owner.ask('messages.GetBotCallbackAnswer', { peer: this.peer, msgId: key.msgId, data: key.data });
    } catch (err) {
      // The popup answer is late, and the edit of the message can still arrive.
      if (!(err instanceof TelegramCallError) || err.telegram !== 'BOT_RESPONSE_TIMEOUT') throw err;
    }
    return this.answer(before, expect, `the button "${key.label}"`);
  }

  async upload(path: string, as: UploadAs, expect: RegExp): Promise<Reply> {
    await this.owner.gap();
    const media = await uploadMedia(this.owner, path, as, this.probe);
    const before = await this.history();
    await this.owner.ask('messages.SendMedia', { peer: this.peer, media, message: '', randomId: randomId() });
    return this.answer(before, expect, `the file ${basename(path)}`);
  }

  private async sendText(text: string, expect: RegExp): Promise<Reply> {
    const before = await this.history();
    await this.owner.ask('messages.SendMessage', { peer: this.peer, message: text, randomId: randomId() });
    return this.answer(before, expect, `"${text}"`);
  }

  /**
   * Polls until an answer matches `expect`. After 20 s, the newest answer or the silence stops the
   * step. A flood wait stops it at once, also when `expect` takes any text.
   */
  private async answer(before: readonly Message[], expect: RegExp, what: string): Promise<Reply> {
    const until = this.owner.clock.now() + REPLY_WAIT_MS;
    let last: Message | undefined;
    while (this.owner.clock.now() < until) {
      await this.owner.clock.sleep(POLL_MS);
      const now = await this.history();
      const found = answersSince(before, now);
      for (const { message } of found) {
        const seconds = floodSeconds(message);
        if (seconds !== undefined) throw new SetupStop('telegram.setup.flood', `BotFather asks for a wait of ${seconds} s: ${message}`, { seconds });
      }
      const match = found.find((m) => expect.test(m.message));
      if (match) return { text: match.message, buttons: labelsOf(keysOf(now, match)) };
      last = found[0];
    }
    if (last === undefined) throw new SetupStop('telegram.setup.silent', `BotFather gave no reply to ${what} in ${REPLY_WAIT_MS / 1000} s.`);
    throw new SetupStop('telegram.setup.reply', `BotFather gave another reply to ${what} than the step expects: ${redactToken(last.message).slice(0, SHOWN_CHARS)}`);
  }

  private async history(): Promise<Message[]> {
    const none = { offsetId: 0, offsetDate: 0, addOffset: 0, maxId: 0, minId: 0, hash: 0n };
    const { messages } = await this.owner.ask<{ messages?: Message[] }>('messages.GetHistory', { peer: this.peer, limit: HISTORY_LIMIT, ...none });
    return (messages ?? []).filter((m) => m.className === 'Message');
  }
}

/** Opens the conversation with BotFather. It sends no message. */
export async function openChat(owner: OwnerLink, probe: VideoProbe): Promise<SetupChat> {
  const { id, accessHash } = await owner.resolve(BOTFATHER);
  return new BotFatherChat(owner, { className: 'InputPeerUser', userId: id, accessHash }, probe);
}
