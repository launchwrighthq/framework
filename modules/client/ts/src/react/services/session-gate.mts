// The Telegram Mini App in a React tree: the context that gives the started Mini App to the page,
// and the session gate that shows the reader's parts after the `initData` exchange.
import { useMounted } from '@launchwrighthq/ui/react';
import { createContext, createElement, type ReactNode, useContext } from 'react';
import type { MiniApp } from '../../services/mini-app.mts';
import type { Store } from '../../services/store.mts';
import type { TelegramSession, TelegramSessionError, TelegramSessionState } from '../../services/telegram.mts';
import { useStore } from './client.mts';

/** The started Mini App of `startClient({ mini: true })`. Undefined on the server and outside a Mini App. */
export const MiniAppContext = createContext<MiniApp | undefined>(undefined);

/** The started Mini App, or undefined on the server and outside a Mini App. */
export function useMiniApp(): MiniApp | undefined {
  return useContext(MiniAppContext);
}

export interface SessionGateProps {
  /** Default: the session of the Mini App that `startClient` started. */
  session?: TelegramSession;
  children?: ReactNode;
  /**
   * Shown on the server, during the hydration and while the exchange runs. Give it the final size
   * of the reader's parts, so the page does not move after the exchange. Default: nothing.
   */
  pending?: ReactNode;
  /** The error screen. Default: a `role="alert"` block with the message and, for `network` and `server`, a retry button. */
  error?: (state: TelegramSessionError) => ReactNode;
  /** The retry button label. Default `Try again`. */
  retryLabel?: string;
}

const PENDING: TelegramSessionState = { status: 'pending' };

/** The session state of a gate with no session: pending, with no change. */
const NO_SESSION: Pick<Store<TelegramSessionState>, 'get' | 'subscribe'> = { get: () => PENDING, subscribe: () => () => undefined };

/**
 * Renders `children` once the Telegram session is ready, and the error screen when the
 * `initData` exchange fails (missing, expired, invalid, network, server). It never renders a
 * blank page for a failed sign-in. The server and the hydration render `pending`, because the
 * server never sees the reader. The box `[data-lw-session-gate]` (display `contents`) names the
 * state, so the parity check finds the parts that change after the exchange.
 */
export function SessionGate(props: SessionGateProps): ReactNode {
  const mini = useMiniApp();
  const session = props.session ?? mini?.session;
  const mounted = useMounted();
  const live = useStore((session?.state ?? NO_SESSION) as Store<TelegramSessionState>);
  const s = mounted ? live : PENDING;
  const status = s.status === 'idle' ? 'pending' : s.status;
  const box = (content: ReactNode): ReactNode => createElement('div', { 'data-lw-session-gate': status, style: { display: 'contents' } }, content);
  if (s.status === 'ready') return box(props.children ?? null);
  if (s.status !== 'error' || session === undefined) return box(props.pending ?? null);
  if (props.error !== undefined) return box(props.error(s));
  const retry = s.reason === 'network' || s.reason === 'server';
  return box(
    createElement(
      'div',
      { role: 'alert', className: 'lw-session-error', 'data-reason': s.reason },
      createElement('p', null, s.message),
      retry ? createElement('button', { type: 'button', onClick: () => void session.retry() }, props.retryLabel ?? 'Try again') : null,
    ),
  );
}
