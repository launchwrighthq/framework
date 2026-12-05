// The state of the Telegram write-access ask of a Mini App.
import { type NotifyWords, requestWriteAccess, type WriteAccessWebApp } from './rules.mts';
import { ScreenState } from './screen-state.mts';

export interface TelegramWriteAccessAskProps {
  /** `window.Telegram.WebApp` of a Mini App. */
  webApp: WriteAccessWebApp | undefined;
  /** True when the bot may write already (`allows_write_to_pm`). */
  allowed: boolean;
  onResult?: (allowed: boolean) => void;
  words?: NotifyWords;
}

export class WriteAccessState extends ScreenState<{ answered: boolean }> {
  constructor() {
    super({ answered: false });
  }

  /** True while the ask shows: the bot may not write yet, and the client can ask. */
  visible(props: Pick<TelegramWriteAccessAskProps, 'webApp' | 'allowed'>, view = this.state): boolean {
    return !props.allowed && !view.answered && props.webApp?.requestWriteAccess !== undefined;
  }

  async ask(props: Pick<TelegramWriteAccessAskProps, 'webApp' | 'onResult'>): Promise<void> {
    const allowed = await requestWriteAccess(props.webApp);
    this.update({ answered: true });
    props.onResult?.(allowed);
  }
}
