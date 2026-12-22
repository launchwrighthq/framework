// The proxy exits of the accounts. `proxy` is an optional peer: it loads only when config
// `userbots.proxy` is on, and the interfaces here list only the members that this module calls.
import { LaunchwrightError, optionalPeer, type Token } from '@launchwrighthq/kernel';
import type { UserbotsConfig } from '../config.mts';
import { UserbotsError } from './errors.mts';

const PROXY_PEER = '@launchwrighthq/proxy';

/** The proxy task of every account. */
export const PROXY_TASK = 'telegram';

export interface PeerAssignment {
  readonly exit: { url(): string };
}

/** The part of the exit pool of `proxy` that this module calls. */
export interface PeerProxyPool<A extends PeerAssignment = PeerAssignment> {
  assign(holder: string, task: string, opts?: { country?: string }): Promise<A | null>;
  release(holder: string, task: string): Promise<boolean>;
  report(assignment: A, scope: 'SESSION', opts: { reason: string }): Promise<void>;
}

export interface ProxyPeer {
  readonly PROXY: Token<PeerProxyPool>;
}

/** `@launchwrighthq/proxy`, or undefined when it is not installed. */
export function proxyPeer(): Promise<ProxyPeer | undefined> {
  return optionalPeer<ProxyPeer>(PROXY_PEER, () => import(/* @vite-ignore */ PROXY_PEER));
}

/** The exit of one connection. */
export interface Exit {
  /** The proxy URL with its password. Never log it. */
  url: string;
  /** Telegram gave no answer over this exit: the next connection of the account gets another one. */
  failed(): Promise<void>;
}

const holderOf = (accountId: string): string => `userbots:${accountId}`;

/** Keeps one exit per account. The pool is undefined when the proxy is off. */
export class Exits {
  constructor(
    private readonly mode: UserbotsConfig['proxy'],
    private readonly pool: PeerProxyPool | undefined,
  ) {}

  /** The exit of an account. Undefined connects direct. Throws `userbots.exit.none` when an exit is required. */
  async of(accountId: string, country: string | null): Promise<Exit | undefined> {
    const { pool } = this;
    if (pool === undefined || this.mode === 'off') return undefined;
    const { assignment, cause } = await this.assign(pool, accountId, country);
    if (assignment === null) {
      if (this.mode === 'optional') return undefined;
      throw new UserbotsError('userbots.exit.none', 'The account has no proxy exit, and userbots.proxy is "required".', { cause });
    }
    return {
      url: assignment.exit.url(),
      failed: () => pool.report(assignment, 'SESSION', { reason: 'Telegram gave no answer over this exit' }),
    };
  }

  private async assign(pool: PeerProxyPool, accountId: string, country: string | null): Promise<{ assignment: PeerAssignment | null; cause?: unknown }> {
    try {
      return { assignment: await pool.assign(holderOf(accountId), PROXY_TASK, country === null ? {} : { country }) };
    } catch (cause) {
      // A task with `required: true` throws in place of an answer of null.
      if (cause instanceof LaunchwrightError && cause.code === 'proxy.unavailable') return { assignment: null, cause };
      throw cause;
    }
  }

  /** Gives the exit back when the account is gone. */
  async release(accountId: string): Promise<void> {
    await this.pool?.release(holderOf(accountId), PROXY_TASK);
  }
}
