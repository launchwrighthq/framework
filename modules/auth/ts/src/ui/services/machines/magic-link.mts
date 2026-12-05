// The state machine of the magic link confirm screen. Opening the link never spends
// it: the confirm takes the CSRF value of `GET /auth/link-csrf`, then POSTs the token and the value.
import { type AuthClient, AuthUiError, type SignInResult } from '../client.mts';
import type { AuthTranslate } from '../messages.mts';
import { navigate, nextUrl } from '../screens.mts';
import { ScreenMachine } from './machine.mts';

export type MagicLinkClient = Pick<AuthClient, 'linkCsrf' | 'confirmMagicLink'>;

export interface MagicLinkConfirmProps {
  client: MagicLinkClient;
  /** The token of the link, from the page path. */
  token: string;
  t?: AuthTranslate;
  /** Default: go to `next` of the answer. */
  onSignedIn?: (result: SignInResult) => void;
  /** The sign-in page, for "Ask for a new link". Default `/`. */
  signInUrl?: string;
}

/** The error codes after which the link cannot work again. */
const CLOSED = new Set(['auth.link.used', 'auth.link.expired', 'auth.link.invalid', 'auth.csrf.invalid']);

export interface MagicLinkState {
  busy: boolean;
  /** True when the link cannot work again: the view shows the way back to the sign-in page. */
  closed: boolean;
  done: boolean;
  error: string | undefined;
}

export class MagicLinkMachine extends ScreenMachine<MagicLinkState> {
  constructor(private readonly props: () => MagicLinkConfirmProps) {
    super({ busy: false, closed: false, done: false, error: undefined }, () => props().t);
  }

  async confirm(): Promise<void> {
    this.set({ busy: true, error: undefined });
    const { client, token, onSignedIn } = this.props();
    try {
      const csrf = await client.linkCsrf();
      const result = await client.confirmMagicLink(token, csrf);
      this.set({ done: true });
      (onSignedIn ?? ((r) => navigate(nextUrl(r))))(result);
    } catch (err) {
      const closed = err instanceof AuthUiError && CLOSED.has(err.code);
      this.set({ error: this.say(err), ...(closed ? { closed } : {}) });
      this.crashOn(err);
    } finally {
      this.set({ busy: false });
    }
  }
}
