// The link that `userbots.run` gives to a project: requests of the read list, and peers by their id.
import type { Clock } from '@launchwrighthq/kernel';
import type { TelegramLink, TelegramObject } from '@launchwrighthq/telegram/mtproto';
import type { AccountRow } from '../schema.mts';
import type { CallKind } from './day.mts';
import { UserbotsError } from './errors.mts';
import { type HeldPeer, type InputForm, inputOf, peerOf, type PeerStore } from './peer-store.mts';

export const RESOLVE_USERNAME = 'contacts.ResolveUsername';

/** The request classes that a run may send. Config `userbots.allow` adds more. */
export const READ_METHODS: readonly string[] = [
  'users.GetUsers',
  'users.GetFullUser',
  RESOLVE_USERNAME,
  'channels.GetFullChannel',
  'messages.GetHistory',
  'messages.Search',
  'stories.GetPeerStories',
  'upload.GetFile',
];

export interface HistoryPage {
  /** 1 to 100. Default 50. */
  limit?: number;
  /** Only messages before this message id. */
  before?: number;
}

/** One connected account for the time of one run. */
export interface UserbotLink {
  readonly account: { readonly id: string; readonly label: string };
  /**
   * Sends one request of the read list. Any other class throws `telegram.mtproto.method` before it
   * is sent. A username lookup that the run did not pay for costs one lookup and waits for the gap.
   */
  invoke<T = TelegramObject>(method: string, params?: Record<string, unknown>): Promise<T>;
  /**
   * The input object of a peer that this account resolved: `InputPeerChannel` as a `peer`,
   * `InputChannel` as an `entity`. Throws `userbots.peer.unknown`.
   */
  input(peerId: string, form?: InputForm): Promise<TelegramObject>;
  /** The newest messages of a peer, newest first. */
  history(peerId: string, page?: HistoryPage): Promise<TelegramObject[]>;
}

export interface LinkParts {
  raw: TelegramLink;
  account: Pick<AccountRow, 'id' | 'label'>;
  peers: PeerStore;
  meter: { pay(kind: CallKind): Promise<void>; check(): void };
  clock: Clock;
  /** The run paid for one lookup. */
  paidLookup: boolean;
}

export function unknownPeer(peerId: string): UserbotsError {
  return new UserbotsError('userbots.peer.unknown', `No account resolved the peer ${peerId}. Look its username up first.`);
}

/** The entities of a `contacts.ResolvedPeer`. */
function resolvedPeers(answer: TelegramObject, username: string): HeldPeer[] {
  const entities = [answer['users'], answer['chats']].flatMap((list) => (Array.isArray(list) ? (list as TelegramObject[]) : []));
  return entities.map((entity) => peerOf(entity, username)).filter((peer) => peer !== undefined);
}

export function userbotLink({ raw, account, peers, meter, clock, paidLookup }: LinkParts): UserbotLink {
  let paid = paidLookup;

  const link: UserbotLink = {
    account: { id: account.id, label: account.label },
    async invoke<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
      const lookup = method === RESOLVE_USERNAME;
      if (lookup && !paid) await meter.pay('lookup');
      if (lookup) paid = false;
      meter.check();
      const answer = await raw.invoke<T>(method, params);
      if (lookup) await peers.save(account.id, resolvedPeers(answer as TelegramObject, String(params['username'] ?? '')), clock.date());
      return answer;
    },
    async input(peerId, form = 'peer') {
      const peer = await peers.get(account.id, peerId);
      if (peer === undefined) throw unknownPeer(peerId);
      return inputOf(peer, form);
    },
    async history(peerId, { limit = 50, before = 0 } = {}) {
      const peer = await link.input(peerId);
      const answer = await link.invoke('messages.GetHistory', { peer, offsetId: before, offsetDate: 0, addOffset: 0, limit, maxId: 0, minId: 0, hash: 0n });
      return Array.isArray(answer['messages']) ? (answer['messages'] as TelegramObject[]) : [];
    },
  };
  return link;
}
