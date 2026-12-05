// The state of the notification panel (the inbox): load, mark read, delete, mute and unmute a type.
import { type InboxItemView, type NotifyClient, NotifyUiError } from './client.mts';
import { type NotifyWords, typeMutes } from './rules.mts';
import { ScreenState } from './screen-state.mts';

export interface NotificationPanelProps {
  client: Pick<NotifyClient, 'inbox' | 'read' | 'remove' | 'mutes' | 'mute' | 'unmute'>;
  words?: NotifyWords;
  /** Opens an item, for example to follow its link. */
  onOpen?: (item: InboxItemView) => void;
}

export interface PanelView {
  /** Undefined until the first load ends. */
  items: InboxItemView[] | undefined;
  /** The mute id of each muted type, by type. */
  muted: Record<string, string>;
  /** True after a load that the server refused: the view shows the retry. */
  failed: boolean;
}

/** True when an item is unread: the view shows "mark all read". */
export function hasUnread(view: PanelView): boolean {
  return (view.items ?? []).some((i) => i.readAt === null);
}

export class NotificationPanelState extends ScreenState<PanelView> {
  constructor(private readonly client: NotificationPanelProps['client']) {
    super({ items: undefined, muted: {}, failed: false });
  }

  async load(): Promise<void> {
    this.update({ failed: false });
    try {
      const [page, mutes] = await Promise.all([this.client.inbox(), this.client.mutes()]);
      this.update({ muted: typeMutes(mutes), items: page.items });
    } catch (err) {
      // A refusal of the server shows the retry; any other error is a bug and goes up.
      if (!(err instanceof NotifyUiError)) throw err;
      this.update({ failed: true });
    }
  }

  /** Marks the items read, all of them without `ids`, and loads the list again. */
  async markRead(ids?: string[]): Promise<void> {
    await this.client.read(ids);
    await this.load();
  }

  async remove(id: string): Promise<void> {
    await this.client.remove(id);
    this.update((s) => ({ items: (s.items ?? []).filter((i) => i.id !== id) }));
  }

  async mute(type: string): Promise<void> {
    const view = await this.client.mute(type);
    this.update((s) => ({ muted: { ...s.muted, [type]: view.id } }));
  }

  async unmute(type: string, id: string): Promise<void> {
    await this.client.unmute(id);
    this.update((s) => ({ muted: Object.fromEntries(Object.entries(s.muted).filter(([t]) => t !== type)) }));
  }
}
