// The signed fake launch of a Mini App parity run: the QA persona as the Telegram user, the
// default theme of the fake host, and the initData exchange path that the run holds.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { requirePeer } from '../../services/peers.mts';
import type { MiniLaunch } from './probe.mts';
import type { QaServer } from './serve.mts';

/** The part of the client module that a Mini App launch uses. */
interface ClientPeer {
  fakeLaunchHash(opts: { botToken: string; user?: Record<string, unknown> }): Promise<string>;
  devLaunchScript(hash: string): string;
  qaLaunchUser(persona: string): Record<string, unknown>;
}

export interface MiniLaunchOptions {
  server: Pick<QaServer, 'botToken' | 'persona' | 'qa'>;
  /** The QA persona of the launch. Default: the first persona of the world files. */
  persona?: string;
}

/** The launch of a Mini App run. Throws `qa.ssr.mini_bot` when config `telegram.bots` has no bot to sign it. */
export async function miniLaunch(o: MiniLaunchOptions): Promise<MiniLaunch> {
  const botToken = o.server.botToken;
  if (botToken === undefined) {
    throw new LaunchwrightError('qa.ssr.mini_bot', 'lw qa ssr --mini signs the Telegram launch with the QA token of a bot, and config telegram.bots has none.');
  }
  const client = await requirePeer<ClientPeer>('@launchwrighthq/client', 'qa.ssr.client', 'lw qa ssr --mini launches through the fake Telegram host of the client module, which is not installed. Run lw add client.');
  const persona = o.persona ?? o.server.persona;
  const hash = await client.fakeLaunchHash({ botToken, ...(persona === undefined ? {} : { user: client.qaLaunchUser(persona) }) });
  return { hash, launchScript: client.devLaunchScript(hash), holdPath: o.server.qa.miniappSessionRoute };
}
