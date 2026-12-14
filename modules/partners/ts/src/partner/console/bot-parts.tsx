/** @jsxImportSource react */
// The shared parts of the bot pages: the wire shapes of the bot routes, the state badge with its
// reason, the bot cell with its avatar and username, and the refusals of a bot write.
import { useConsole, usePoll, type Poll } from '@launchwrighthq/console/react';
import { CopyButton, StatusBadge, type StatusTone } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import type { BotWire } from '../../http/bots-schema.mts';
import { usePartnerScope } from './scope.tsx';

export type { BotWire };

/** The answer of `GET /bots`: the bots, the live bots against the cap, and whether a manager bot runs. */
export interface BotList {
  rows: BotWire[];
  live: number;
  max: number;
  manager: boolean;
}

/** The answer of `GET /bots/username`. */
export interface UsernameCheck {
  state: 'invalid' | 'taken' | 'ours' | 'free' | 'unknown';
  requested: boolean;
}

const STATES: Record<BotWire['state'], { label: string; tone: StatusTone }> = {
  requested: { label: 'Pending review', tone: 'warning' },
  approved: { label: 'In progress', tone: 'info' },
  active: { label: 'Active', tone: 'success' },
  suspended: { label: 'Suspended', tone: 'error' },
  rejected: { label: 'Rejected', tone: 'error' },
  withdrawn: { label: 'Withdrawn', tone: 'neutral' },
  deleted: { label: 'Deleted', tone: 'neutral' },
};

export const botStateLabel = (state: BotWire['state']): string => STATES[state].label;

export const BOT_REFUSALS: Record<string, string> = {
  'partners.bot.name': 'A bot name has 3 to 64 characters.',
  'partners.bot.username': 'A bot username has 5 to 32 letters, digits or _, starts with a letter and ends with "bot".',
  'partners.bot.username_taken': 'Another bot has this username. Try another one.',
  'partners.bot.welcome': 'A welcome has 1,000 characters at most.',
  'partners.bot.button': 'A button has 24 characters at most and needs a custom welcome.',
  'partners.bot.note': 'A note has 500 characters at most.',
  'partners.bot.art': 'The art upload is missing or incomplete. Upload it again.',
  'partners.bot.art_type': 'The art is a JPEG, PNG or WebP picture, or an MP4 video.',
  'partners.bot.art_size': 'A picture is 5 MB at most and a video 20 MB at most.',
  'partners.bot.art_crop': 'Crop the picture to 1280 by 720.',
  'partners.bot.art_length': 'A video is 60 seconds at most.',
  'partners.bot.no_storage': 'The app keeps no uploads. Pick the automatic art or a brand art.',
  'partners.bot.cap': 'The partner has the most bots it may have. Delete a bot first.',
  'partners.bot.request_open': 'A request of this bot waits for review already.',
  'partners.bot.locked': 'An operator sets this bot up now. Edit it when it is live.',
  'partners.bot.off': 'Bots are off for this partner.',
  'partners.link.cap': 'The partner has the most links it may have. Delete a link first.',
};

/** The state of a bot, with its reason or its waiting edit under it. */
export function BotState({ bot }: { bot: BotWire }): ReactNode {
  const s = STATES[bot.state];
  const line = bot.pendingEdit !== null ? 'An edit waits for review.' : bot.reason;
  return (
    <span className="lw-partners-stack">
      <span>
        <StatusBadge tone={s.tone}>{s.label}</StatusBadge>
      </span>
      {line !== null && line !== '' ? <small>{line}</small> : null}
    </span>
  );
}

/** The first letter of a name in a round avatar. */
export function BotAvatar({ name }: { name: string }): ReactNode {
  return (
    <span className="lw-partners-bot-avatar" aria-hidden="true">
      {(name.trim()[0] ?? '?').toUpperCase()}
    </span>
  );
}

/** A bot by its name and handle: the live username with copy, else the username it asks for. */
export function BotCell({ name, username, suggested }: { name: string; username: string | null; suggested: string }): ReactNode {
  return (
    <span className="lw-partners-bot-cell">
      <BotAvatar name={name} />
      <span className="lw-partners-stack">
        <span>{name}</span>
        {username !== null ? (
          <small className="lw-partners-address">
            @{username}
            <CopyButton text={`@${username}`} label={`Copy @${username}`} />
          </small>
        ) : (
          <small>suggested @{suggested}</small>
        )}
      </span>
    </span>
  );
}

/** The bots of the partner of the scope. */
export function useBots(opts: { skip?: boolean } = {}): Poll<BotList> {
  const { client } = useConsole();
  const scope = usePartnerScope();
  return usePoll((signal) => client.get<BotList>(scope.path('/bots'), undefined, signal), 60_000, { key: scope.path(''), skip: opts.skip ?? false });
}
