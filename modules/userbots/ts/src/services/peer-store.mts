// The rows of `userbots.peers`, and the peers of the Telegram answers that fill them.
import type { Db } from '@launchwrighthq/db';
import type { TelegramObject } from '@launchwrighthq/telegram/mtproto';
import { and, desc, eq, isNotNull, sql } from 'drizzle-orm';
import { type PeerKind, type PeerRow, peers } from '../schema.mts';

/** A public account, channel or group. */
export interface FoundPeer {
  kind: PeerKind;
  /** The Telegram id, in decimal digits, with no `-100` prefix. */
  id: string;
  username: string | null;
  title: string;
}

/** A peer of an answer, with the hash that the account needs to read it. */
export interface HeldPeer extends FoundPeer {
  accessHash: string;
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/** Every active username of a user or a channel: Telegram gives one name in `username` or several in `usernames`. */
function usernamesOf(entity: TelegramObject): string[] {
  const many = Array.isArray(entity['usernames']) ? (entity['usernames'] as TelegramObject[]).filter((u) => u['active'] === true).map((u) => text(u['username'])) : [];
  return [text(entity['username']), ...many].filter((name) => name !== '');
}

/**
 * The peer of a `User` or `Channel` of an answer. Undefined for any other constructor, and for a
 * `min` one: its hash reads nothing. `wanted` is the username to keep when the entity has several.
 */
export function peerOf(entity: TelegramObject, wanted?: string): HeldPeer | undefined {
  const { className, id, accessHash } = entity;
  if ((className !== 'User' && className !== 'Channel') || typeof accessHash !== 'bigint' || entity['min'] === true) return undefined;
  const names = usernamesOf(entity);
  const username = names.find((name) => name.toLowerCase() === wanted?.toLowerCase()) ?? names[0] ?? null;
  const title = className === 'User' ? [text(entity['firstName']), text(entity['lastName'])].filter((part) => part !== '').join(' ') : text(entity['title']);
  const kind: PeerKind = className === 'User' ? (entity['bot'] === true ? 'bot' : 'user') : entity['megagroup'] === true || entity['gigagroup'] === true ? 'group' : 'channel';
  return { kind, id: String(id), username, title, accessHash: String(accessHash) };
}

export type InputForm = 'peer' | 'entity';

/** The input object of a stored peer: `InputPeerChannel` as a `peer`, and `InputChannel` as an `entity`. */
export function inputOf(peer: Pick<PeerRow, 'kind' | 'peerId' | 'accessHash'>, form: InputForm = 'peer'): TelegramObject {
  const accessHash = BigInt(peer.accessHash);
  const id = BigInt(peer.peerId);
  const user = peer.kind === 'user' || peer.kind === 'bot';
  if (user) return { className: form === 'peer' ? 'InputPeerUser' : 'InputUser', userId: id, accessHash };
  return { className: form === 'peer' ? 'InputPeerChannel' : 'InputChannel', channelId: id, accessHash };
}

export class PeerStore {
  constructor(private readonly db: Db) {}

  async get(accountId: string, peerId: string): Promise<PeerRow | undefined> {
    const [row] = await this.db
      .select()
      .from(peers)
      .where(and(eq(peers.accountId, accountId), eq(peers.peerId, peerId)));
    return row;
  }

  /** True when any account resolved the peer. */
  async isKnown(peerId: string): Promise<boolean> {
    const [row] = await this.db.select({ peerId: peers.peerId }).from(peers).where(eq(peers.peerId, peerId)).limit(1);
    return row !== undefined;
  }

  /** The newest row of a username that any account resolved. */
  async byUsername(username: string): Promise<PeerRow | undefined> {
    const [row] = await this.db.select().from(peers).where(eq(peers.username, username.toLowerCase())).orderBy(desc(peers.resolvedAt)).limit(1);
    return row;
  }

  /** The newest username of a peer that any account resolved. */
  async usernameOf(peerId: string): Promise<string | undefined> {
    const [row] = await this.db
      .select({ username: peers.username })
      .from(peers)
      .where(and(eq(peers.peerId, peerId), isNotNull(peers.username)))
      .orderBy(desc(peers.resolvedAt))
      .limit(1);
    return row?.username ?? undefined;
  }

  async save(accountId: string, found: readonly HeldPeer[], now: Date): Promise<void> {
    if (found.length === 0) return;
    await this.db
      .insert(peers)
      .values(found.map((p) => ({ accountId, peerId: p.id, username: p.username?.toLowerCase() ?? null, kind: p.kind, accessHash: p.accessHash, resolvedAt: now })))
      .onConflictDoUpdate({
        target: [peers.accountId, peers.peerId],
        set: { username: sql`excluded.username`, kind: sql`excluded.kind`, accessHash: sql`excluded.access_hash`, resolvedAt: now },
      });
  }
}
