import type { FetchLike } from '../../src/index.mts';

/** One Bot API call that the fake answered. */
export interface BotCall {
  method: string;
  params: Record<string, unknown>;
  /** The message id that a `sendMessage` answer gave. */
  messageId?: number;
}

const answer = (status: number, json: unknown): Response => new Response(JSON.stringify(json), { status, headers: { 'content-type': 'application/json' } });

/**
 * A Bot API that answers `sendMessage` with a new message id from 101 up and `editMessageText`
 * with true, in the answer shape of the Bot API. A chat in `failing` gets `400 chat not found`.
 */
export class FakeBotApi {
  readonly calls: BotCall[] = [];
  readonly failing = new Set<string>();
  private nextId = 100;

  readonly fetch: FetchLike = async (url, init) => {
    const m = /^https:\/\/api\.telegram\.org\/bot[^/]+\/(\w+)$/.exec(url);
    if (!m) throw new Error('fake Bot API: the URL is not a Bot API method URL');
    const method = m[1] as string;
    const params = JSON.parse(init.body ?? '{}') as Record<string, unknown>;
    const call: BotCall = { method, params };
    this.calls.push(call);
    if (this.failing.has(String(params.chat_id))) return answer(400, { ok: false, error_code: 400, description: 'Bad Request: chat not found' });
    if (method === 'sendMessage') {
      this.nextId += 1;
      call.messageId = this.nextId;
      return answer(200, { ok: true, result: { message_id: this.nextId, date: 0, chat: { id: Number(params.chat_id), type: 'group' }, text: params.text } });
    }
    if (method === 'editMessageText') return answer(200, { ok: true, result: true });
    return answer(400, { ok: false, error_code: 400, description: `Bad Request: method ${method} is not in the fake` });
  };

  /** The `sendMessage` calls, to one chat when given. */
  sends(chatId?: string): BotCall[] {
    return this.calls.filter((c) => c.method === 'sendMessage' && (chatId === undefined || String(c.params.chat_id) === chatId));
  }

  edits(): BotCall[] {
    return this.calls.filter((c) => c.method === 'editMessageText');
  }
}
