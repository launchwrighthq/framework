// The state of the soft push prompt that shows before the browser permission prompt.
import { type NotifyWords, type PushPermission, type PushPromptMemory, type PushPromptRules, shouldAskPush } from './rules.mts';
import { ScreenState } from './screen-state.mts';

export interface PushPromptProps {
  permission: PushPermission;
  memory: PushPromptMemory;
  /** Epoch milliseconds, from the app clock. */
  now: number;
  rules?: PushPromptRules;
  /** Subscribes the device, for example `subscribePush` of `client` with path `/v1/notifications/push-subscriptions`. */
  subscribe: () => Promise<void>;
  /** Stores the memory after "not now". */
  onDismiss: (memory: PushPromptMemory) => void;
  words?: NotifyWords;
}

export class PushPromptState extends ScreenState<{ done: boolean; busy: boolean }> {
  constructor() {
    super({ done: false, busy: false });
  }

  /** True while the prompt shows. A denied permission is final. */
  visible(props: Pick<PushPromptProps, 'permission' | 'memory' | 'now' | 'rules'>, view = this.state): boolean {
    return !view.done && shouldAskPush(props.permission, props.memory, props.now, props.rules);
  }

  async accept(subscribe: PushPromptProps['subscribe']): Promise<void> {
    this.update({ busy: true });
    try {
      await subscribe();
      this.update({ done: true });
    } finally {
      this.update({ busy: false });
    }
  }

  /** "Not now": stores the time of the answer and hides the prompt. */
  later(props: Pick<PushPromptProps, 'memory' | 'now' | 'onDismiss'>): void {
    props.onDismiss({ ...props.memory, dismissedAt: props.now });
    this.update({ done: true });
  }
}
