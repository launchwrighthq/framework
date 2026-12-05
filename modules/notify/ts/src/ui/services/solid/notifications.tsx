/** @jsxImportSource solid-js */
// The Solid views of the notification screens: the bell, the panel, the preference
// matrix, the push prompt and the Telegram write-access ask. Each screen keeps its state in a file
// of `ui/services` without a UI library; a view here only binds it.
import { Button } from '@launchwrighthq/ui/solid';
import { createSignal, For, type JSX, onCleanup, onMount, Show } from 'solid-js';
import type { ModeView, NotifyClient } from '../client.mts';
import { hasUnread, NotificationPanelState, type NotificationPanelProps } from '../panel.mts';
import { cellOf, matrixAxes, MODES, PreferencesMatrixState, type PreferencesMatrixProps } from '../preferences-matrix.mts';
import { PushPromptState, type PushPromptProps } from '../push-prompt.mts';
import { badgeText, type NotificationBellProps, NOTIFY_WORDS_EN } from '../rules.mts';
import { type TelegramWriteAccessAskProps, WriteAccessState } from '../write-access.mts';
import { screenView } from './bind.mts';

export type { NotificationBellProps, NotificationPanelProps, PreferencesMatrixProps, PushPromptProps, TelegramWriteAccessAskProps };

/** A bell button with the unread count; the badge says `99+` above 99. */
export function NotificationBell(props: NotificationBellProps): JSX.Element {
  const words = () => props.words ?? NOTIFY_WORDS_EN;
  return (
    <button type="button" class="lw-notify-bell" aria-label={words().bell(props.count)} onClick={() => props.onClick?.()}>
      <svg class="lw-notify-bell-icon" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
        <path fill="currentColor" d="M12 22a2 2 0 0 0 2-2h-4a2 2 0 0 0 2 2Zm6-6V11a6 6 0 0 0-5-5.9V4a1 1 0 0 0-2 0v1.1A6 6 0 0 0 6 11v5l-2 2v1h16v-1Z" />
      </svg>
      <Show when={badgeText(props.count) !== ''}>
        <span class="lw-notify-badge" aria-hidden="true">
          {badgeText(props.count)}
        </span>
      </Show>
    </button>
  );
}

/** The unread count of the user, kept live through the SSE stream. */
export function createUnreadCount(client: Pick<NotifyClient, 'stream'>): () => number {
  const [count, setCount] = createSignal(0);
  onMount(() => {
    const close = client.stream({ onUnread: setCount });
    onCleanup(close);
  });
  return count;
}

/** The inbox: the list newest first, mark one or all read, delete, mute the type of an item, and an empty state. */
export function NotificationPanel(props: NotificationPanelProps): JSX.Element {
  const words = () => props.words ?? NOTIFY_WORDS_EN;
  const panel = new NotificationPanelState(props.client);
  const view = screenView(panel);
  onMount(() => void panel.load());
  return (
    <section class="lw-notify-panel" aria-label={words().panelTitle}>
      <header>
        <h2>{words().panelTitle}</h2>
        <Show when={hasUnread(view())}>
          <Button variant="ghost" size="sm" onClick={() => void panel.markRead()}>
            {words().markAllRead}
          </Button>
        </Show>
      </header>
      <Show when={view().failed}>
        <p role="alert">{words().loadFailed}</p>
        <Button variant="secondary" size="sm" onClick={() => void panel.load()}>
          {words().retry}
        </Button>
      </Show>
      <Show when={view().items?.length === 0}>
        <p class="lw-notify-empty">{words().empty}</p>
      </Show>
      <ul>
        <For each={view().items ?? []}>
          {(item) => {
            const muteId = () => view().muted[item.type];
            return (
              <li data-unread={item.readAt === null ? 'true' : 'false'}>
                <button type="button" class="lw-notify-item" onClick={() => props.onOpen?.(item)}>
                  <Show when={item.title}>
                    <strong>{item.title}</strong>
                  </Show>
                  <span>{item.body}</span>
                </button>
                <Show when={item.readAt === null}>
                  <Button variant="ghost" size="sm" onClick={() => void panel.markRead([item.id])}>
                    {words().markRead}
                  </Button>
                </Show>
                <Button variant="ghost" size="sm" onClick={() => void panel.remove(item.id)}>
                  {words().remove}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => void (muteId() === undefined ? panel.mute(item.type) : panel.unmute(item.type, muteId() as string))}>
                  {muteId() === undefined ? words().mute : words().unmute}
                </Button>
              </li>
            );
          }}
        </For>
      </ul>
    </section>
  );
}

/** One row per type, one select per channel with the modes. */
export function PreferencesMatrix(props: PreferencesMatrixProps): JSX.Element {
  const words = () => props.words ?? NOTIFY_WORDS_EN;
  const matrix = new PreferencesMatrixState(props.client);
  const view = screenView(matrix);
  onMount(() => void matrix.load());
  const axes = () => matrixAxes(view());
  return (
    <table class="lw-notify-matrix">
      <caption>{words().preferencesTitle}</caption>
      <thead>
        <tr>
          <th scope="col" />
          <For each={axes().channels}>{(channel) => <th scope="col">{channel}</th>}</For>
        </tr>
      </thead>
      <tbody>
        <For each={axes().types}>
          {(type) => (
            <tr>
              <th scope="row">{props.typeLabel?.(type) ?? type}</th>
              <For each={axes().channels}>
                {(channel) => (
                  <td>
                    <Show when={cellOf(view(), type, channel)}>
                      {(cell) => (
                        <select aria-label={`${props.typeLabel?.(type) ?? type} ${channel}`} value={cell().mode} onChange={(e) => void matrix.change(type, channel, e.currentTarget.value as ModeView)}>
                          <For each={MODES}>{(mode) => <option value={mode}>{words().modes[mode]}</option>}</For>
                        </select>
                      )}
                    </Show>
                  </td>
                )}
              </For>
            </tr>
          )}
        </For>
      </tbody>
    </table>
  );
}

/** The soft ask before the browser permission prompt. A denied permission is final. */
export function PushPrompt(props: PushPromptProps): JSX.Element {
  const words = () => props.words ?? NOTIFY_WORDS_EN;
  const prompt = new PushPromptState();
  const view = screenView(prompt);
  return (
    <Show when={prompt.visible(props, view())}>
      <section class="lw-notify-ask" role="dialog" aria-label={words().pushTitle}>
        <h2>{words().pushTitle}</h2>
        <p>{words().pushText}</p>
        <Button loading={view().busy} onClick={() => void prompt.accept(props.subscribe)}>
          {words().pushAccept}
        </Button>
        <Button variant="ghost" onClick={() => prompt.later(props)}>
          {words().pushLater}
        </Button>
      </section>
    </Show>
  );
}

/** In a Mini App: asks the user to let the bot write. Hidden when the bot may write or the client cannot ask. */
export function TelegramWriteAccessAsk(props: TelegramWriteAccessAskProps): JSX.Element {
  const words = () => props.words ?? NOTIFY_WORDS_EN;
  const ask = new WriteAccessState();
  const view = screenView(ask);
  return (
    <Show when={ask.visible(props, view())}>
      <section class="lw-notify-ask" aria-label={words().writeTitle}>
        <h2>{words().writeTitle}</h2>
        <p>{words().writeText}</p>
        <Button onClick={() => void ask.ask(props)}>{words().writeAccept}</Button>
      </section>
    </Show>
  );
}
