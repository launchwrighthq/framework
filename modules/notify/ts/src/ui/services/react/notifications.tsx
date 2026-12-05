/** @jsxImportSource react */
// The React views of the notification screens: the bell, the panel, the preference
// matrix, the push prompt and the Telegram write-access ask. Each screen keeps its state in a file
// of `ui/services` without a UI library; a view here only binds it.
import { Button } from '@launchwrighthq/ui/react';
import { type ReactNode, useEffect, useState } from 'react';
import type { ModeView, NotifyClient } from '../client.mts';
import { hasUnread, NotificationPanelState, type NotificationPanelProps } from '../panel.mts';
import { cellOf, matrixAxes, MODES, PreferencesMatrixState, type PreferencesMatrixProps } from '../preferences-matrix.mts';
import { PushPromptState, type PushPromptProps } from '../push-prompt.mts';
import { badgeText, type NotificationBellProps, NOTIFY_WORDS_EN } from '../rules.mts';
import { type TelegramWriteAccessAskProps, WriteAccessState } from '../write-access.mts';
import { useScreen } from './bind.mts';

export type { NotificationBellProps, NotificationPanelProps, PreferencesMatrixProps, PushPromptProps, TelegramWriteAccessAskProps };

/** A bell button with the unread count; the badge says `99+` above 99. */
export function NotificationBell({ count, onClick, words = NOTIFY_WORDS_EN }: NotificationBellProps): ReactNode {
  const badge = badgeText(count);
  return (
    <button type="button" className="lw-notify-bell" aria-label={words.bell(count)} onClick={() => onClick?.()}>
      <svg className="lw-notify-bell-icon" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
        <path fill="currentColor" d="M12 22a2 2 0 0 0 2-2h-4a2 2 0 0 0 2 2Zm6-6V11a6 6 0 0 0-5-5.9V4a1 1 0 0 0-2 0v1.1A6 6 0 0 0 6 11v5l-2 2v1h16v-1Z" />
      </svg>
      {badge !== '' && (
        <span className="lw-notify-badge" aria-hidden="true">
          {badge}
        </span>
      )}
    </button>
  );
}

/** The unread count of the user, kept live through the SSE stream. */
export function useUnreadCount(client: Pick<NotifyClient, 'stream'>): number {
  const [count, setCount] = useState(0);
  useEffect(() => client.stream({ onUnread: setCount }), [client]);
  return count;
}

/** The inbox: the list newest first, mark one or all read, delete, mute the type of an item, and an empty state. */
export function NotificationPanel({ client, words = NOTIFY_WORDS_EN, onOpen }: NotificationPanelProps): ReactNode {
  const [panel, view] = useScreen(() => new NotificationPanelState(client), [client]);
  useEffect(() => void panel.load(), [panel]);
  const items = view.items ?? [];
  return (
    <section className="lw-notify-panel" aria-label={words.panelTitle}>
      <header>
        <h2>{words.panelTitle}</h2>
        {hasUnread(view) && (
          <Button variant="ghost" size="sm" onClick={() => void panel.markRead()}>
            {words.markAllRead}
          </Button>
        )}
      </header>
      {view.failed && (
        <>
          <p role="alert">{words.loadFailed}</p>
          <Button variant="secondary" size="sm" onClick={() => void panel.load()}>
            {words.retry}
          </Button>
        </>
      )}
      {view.items?.length === 0 && <p className="lw-notify-empty">{words.empty}</p>}
      <ul>
        {items.map((item) => {
          const muteId = view.muted[item.type];
          return (
            <li key={item.id} data-unread={item.readAt === null ? 'true' : 'false'}>
              <button type="button" className="lw-notify-item" onClick={() => onOpen?.(item)}>
                {item.title && <strong>{item.title}</strong>}
                <span>{item.body}</span>
              </button>
              {item.readAt === null && (
                <Button variant="ghost" size="sm" onClick={() => void panel.markRead([item.id])}>
                  {words.markRead}
                </Button>
              )}
              <Button variant="ghost" size="sm" onClick={() => void panel.remove(item.id)}>
                {words.remove}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => void (muteId === undefined ? panel.mute(item.type) : panel.unmute(item.type, muteId))}>
                {muteId === undefined ? words.mute : words.unmute}
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** One row per type, one select per channel with the modes. */
export function PreferencesMatrix({ client, words = NOTIFY_WORDS_EN, typeLabel }: PreferencesMatrixProps): ReactNode {
  const [matrix, view] = useScreen(() => new PreferencesMatrixState(client), [client]);
  useEffect(() => void matrix.load(), [matrix]);
  const { types, channels } = matrixAxes(view);
  return (
    <table className="lw-notify-matrix">
      <caption>{words.preferencesTitle}</caption>
      <thead>
        <tr>
          <th scope="col" />
          {channels.map((channel) => (
            <th scope="col" key={channel}>
              {channel}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {types.map((type) => (
          <tr key={type}>
            <th scope="row">{typeLabel?.(type) ?? type}</th>
            {channels.map((channel) => {
              const cell = cellOf(view, type, channel);
              return (
                <td key={channel}>
                  {cell && (
                    <select aria-label={`${typeLabel?.(type) ?? type} ${channel}`} value={cell.mode} onChange={(e) => void matrix.change(type, channel, e.currentTarget.value as ModeView)}>
                      {MODES.map((mode) => (
                        <option key={mode} value={mode}>
                          {words.modes[mode]}
                        </option>
                      ))}
                    </select>
                  )}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The soft ask before the browser permission prompt. A denied permission is final. */
export function PushPrompt(props: PushPromptProps): ReactNode {
  const words = props.words ?? NOTIFY_WORDS_EN;
  const [prompt, view] = useScreen(() => new PushPromptState(), []);
  if (!prompt.visible(props, view)) return null;
  return (
    <section className="lw-notify-ask" role="dialog" aria-label={words.pushTitle}>
      <h2>{words.pushTitle}</h2>
      <p>{words.pushText}</p>
      <Button loading={view.busy} onClick={() => void prompt.accept(props.subscribe)}>
        {words.pushAccept}
      </Button>
      <Button variant="ghost" onClick={() => prompt.later(props)}>
        {words.pushLater}
      </Button>
    </section>
  );
}

/** In a Mini App: asks the user to let the bot write. Hidden when the bot may write or the client cannot ask. */
export function TelegramWriteAccessAsk(props: TelegramWriteAccessAskProps): ReactNode {
  const words = props.words ?? NOTIFY_WORDS_EN;
  const [ask, view] = useScreen(() => new WriteAccessState(), []);
  if (!ask.visible(props, view)) return null;
  return (
    <section className="lw-notify-ask" aria-label={words.writeTitle}>
      <h2>{words.writeTitle}</h2>
      <p>{words.writeText}</p>
      <Button onClick={() => void ask.ask(props)}>{words.writeAccept}</Button>
    </section>
  );
}
