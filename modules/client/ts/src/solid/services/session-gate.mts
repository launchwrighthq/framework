// The Telegram Mini App in a Solid tree: the context that gives the started Mini App to the page,
// and the session gate that shows the reader's parts after the `initData` exchange.
import { useMounted } from '@launchwrighthq/ui/solid';
import { type Accessor, createComponent, createContext, createMemo, type JSX, untrack, useContext } from 'solid-js';
import { Dynamic } from 'solid-js/web';
import type { MiniApp } from '../../services/mini-app.mts';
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
  children: JSX.Element;
  /**
   * Shown on the server, during the hydration and while the exchange runs. Give it the final size
   * of the reader's parts, so the page does not move after the exchange. Default: nothing.
   */
  pending?: JSX.Element;
  /** The error screen. Default: a `role="alert"` block with the message and, for `network` and `server`, a retry button. */
  error?: (state: TelegramSessionError) => JSX.Element;
  /** The retry button label. Default `Try again`. */
  retryLabel?: string;
}

function defaultError(state: TelegramSessionError, session: TelegramSession, retryLabel: string): HTMLElement {
  const box = document.createElement('div');
  box.setAttribute('role', 'alert');
  box.className = 'lw-session-error';
  box.dataset.reason = state.reason;
  const text = document.createElement('p');
  text.textContent = state.message;
  box.append(text);
  if (state.reason === 'network' || state.reason === 'server') {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = retryLabel;
    button.addEventListener('click', () => {
      void session.retry();
    });
    box.append(button);
  }
  return box;
}

const PENDING: TelegramSessionState = { status: 'pending' };

/**
 * Renders `children` once the Telegram session is ready, and the error screen when the
 * `initData` exchange fails (missing, expired, invalid, network, server). It never renders a
 * blank page for a failed sign-in. The server and the hydration render `pending`, because the
 * server never sees the reader. The box `[data-lw-session-gate]` (display `contents`) names the
 * state, so the parity check finds the parts that change after the exchange.
 */
export function SessionGate(props: SessionGateProps): JSX.Element {
  const mini = useMiniApp();
  const session = props.session ?? mini?.session;
  const mounted = useMounted();
  const state: Accessor<TelegramSessionState> = session === undefined ? () => PENDING : useStore(session.state);
  // The branch changes only between pending, ready and each error reason. A JSX prop builds new
  // nodes on each read, so the hydrated pending nodes stay until the branch changes.
  const branch = createMemo((): string => {
    const s = mounted() ? state() : PENDING;
    if (s.status === 'ready') return 'ready';
    return s.status === 'error' ? `error:${s.reason}` : 'pending';
  });
  return createComponent(Dynamic, {
    component: 'div',
    style: 'display:contents',
    get 'data-lw-session-gate'() {
      return branch().split(':')[0];
    },
    get children() {
      const b = branch();
      return untrack(() => {
        const s = state();
        if (b === 'ready') return props.children;
        if (s.status === 'error' && session !== undefined) return props.error === undefined ? defaultError(s, session, props.retryLabel ?? 'Try again') : props.error(s);
        return props.pending;
      });
    },
  });
}
