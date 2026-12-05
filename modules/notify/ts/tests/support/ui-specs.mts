// The specs of the notify/ui parts. The Solid and the React DOM tests run them on their own kit.
import { fireEvent, screen, waitFor } from '@testing-library/dom';
import { afterEach, describe, expect, it } from 'vitest';
import type { InboxItemView, ModeView, MuteView, NotifyClient, PreferenceCellView, PushPromptMemory } from '../../src/ui/index.mts';

export type PartName = 'NotificationBell' | 'NotificationPanel' | 'PreferencesMatrix' | 'PushPrompt' | 'TelegramWriteAccessAsk';

export interface Lib {
  name: string;
  mount(name: PartName, props: Record<string, unknown>): void;
  cleanup(): void;
}

const item = (id: string, body: string, readAt: string | null = null): InboxItemView => ({
  id,
  type: 'shop.news',
  title: `Title ${id}`,
  body,
  link: null,
  data: null,
  readAt,
  createdAt: '2026-11-13T09:00:00.000Z',
});

/** A client of one user's inbox in memory, with a record of each call. */
export function memoryClient(items: InboxItemView[], cells: PreferenceCellView[] = [], mutes: MuteView[] = []) {
  const calls: string[] = [];
  let list = [...items];
  let matrix = [...cells];
  let muted = [...mutes];
  const client: Pick<NotifyClient, 'inbox' | 'read' | 'remove' | 'preferences' | 'setPreference' | 'mutes' | 'mute' | 'unmute'> = {
    async inbox() {
      calls.push('inbox');
      return { items: list, unread: list.filter((i) => i.readAt === null).length };
    },
    async read(ids) {
      calls.push(`read:${ids?.join(',') ?? 'all'}`);
      list = list.map((i) => (ids === undefined || ids.includes(i.id) ? { ...i, readAt: i.readAt ?? '2026-11-13T10:00:00.000Z' } : i));
      return { read: 1, unread: list.filter((i) => i.readAt === null).length };
    },
    async remove(id) {
      calls.push(`remove:${id}`);
      list = list.filter((i) => i.id !== id);
    },
    async preferences() {
      return matrix;
    },
    async setPreference(type, channel, mode) {
      calls.push(`set:${type}:${channel}:${mode}`);
      const cell = { type, channel, mode: mode as ModeView, defaultMode: 'instant' as ModeView, custom: true };
      matrix = matrix.map((c) => (c.type === type && c.channel === channel ? cell : c));
      return cell;
    },
    async mutes() {
      return muted;
    },
    async mute(type) {
      calls.push(`mute:${type}`);
      const view: MuteView = { id: `mute-${muted.length + 1}`, type, subject: null, until: null, createdAt: '2026-11-13T10:00:00.000Z' };
      muted = [...muted, view];
      return view;
    },
    async unmute(id) {
      calls.push(`unmute:${id}`);
      muted = muted.filter((m) => m.id !== id);
    },
  };
  return { client, calls };
}

export function uiSpecs(lib: Lib): void {
  describe(`notify/ui on ${lib.name}`, () => {
    afterEach(() => lib.cleanup());

    it('shows the unread count on the bell and caps the badge at 99+', () => {
      lib.mount('NotificationBell', { count: 120 });
      const bell = screen.getByRole('button', { name: 'Notifications, 120 unread' });
      expect(bell.textContent).toBe('99+');
    });

    it('shows no badge on the bell with nothing unread', () => {
      lib.mount('NotificationBell', { count: 0 });
      expect(screen.getByRole('button', { name: 'Notifications' }).textContent).toBe('');
    });

    it('lists the inbox and marks one item read, then all items read', async () => {
      const { client, calls } = memoryClient([item('a', 'first'), item('b', 'second')]);
      lib.mount('NotificationPanel', { client });
      await screen.findByText('first');
      fireEvent.click(screen.getAllByRole('button', { name: 'Mark read' })[0]!);
      await waitFor(() => expect(screen.getAllByRole('button', { name: 'Mark read' })).toHaveLength(1));
      fireEvent.click(screen.getByRole('button', { name: 'Mark all read' }));
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Mark all read' })).toBeNull());
      expect(calls.filter((c) => c.startsWith('read:'))).toEqual(['read:a', 'read:all']);
    });

    it('deletes an item and shows the empty state', async () => {
      const { client, calls } = memoryClient([item('a', 'only', '2026-11-13T09:30:00.000Z')]);
      lib.mount('NotificationPanel', { client });
      await screen.findByText('only');
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
      await screen.findByText('No notifications yet.');
      expect(calls).toContain('remove:a');
    });

    it('mutes the type of an item from the panel and unmutes it again', async () => {
      const { client, calls } = memoryClient([item('a', 'first'), item('b', 'second')]);
      lib.mount('NotificationPanel', { client });
      await screen.findByText('first');
      fireEvent.click(screen.getAllByRole('button', { name: 'Mute' })[0]!);
      await waitFor(() => expect(screen.getAllByRole('button', { name: 'Unmute' })).toHaveLength(2));
      fireEvent.click(screen.getAllByRole('button', { name: 'Unmute' })[1]!);
      await waitFor(() => expect(screen.getAllByRole('button', { name: 'Mute' })).toHaveLength(2));
      expect(calls.filter((c) => c.startsWith('mute:') || c.startsWith('unmute:'))).toEqual(['mute:shop.news', 'unmute:mute-1']);
    });

    it('shows a type that the user muted before as muted', async () => {
      const mute: MuteView = { id: 'm9', type: 'shop.news', subject: null, until: null, createdAt: '2026-11-12T09:00:00.000Z' };
      const { client, calls } = memoryClient([item('a', 'first')], [], [mute]);
      lib.mount('NotificationPanel', { client });
      fireEvent.click(await screen.findByRole('button', { name: 'Unmute' }));
      await screen.findByRole('button', { name: 'Mute' });
      expect(calls).toContain('unmute:m9');
    });

    it('sets a preference cell from the matrix', async () => {
      const cells: PreferenceCellView[] = [
        { type: 'shop.news', channel: 'email', mode: 'instant', defaultMode: 'instant', custom: false },
        { type: 'shop.news', channel: 'in-app', mode: 'instant', defaultMode: 'instant', custom: false },
      ];
      const { client, calls } = memoryClient([], cells);
      lib.mount('PreferencesMatrix', { client });
      const select = (await screen.findByRole('combobox', { name: 'shop.news email' })) as HTMLSelectElement;
      fireEvent.change(select, { target: { value: 'daily' } });
      await waitFor(() => expect(calls).toContain('set:shop.news:email:daily'));
    });

    it('asks for push after the launch count and stores a not now', () => {
      const dismissed: PushPromptMemory[] = [];
      lib.mount('PushPrompt', { permission: 'default', memory: { sessions: 2 }, now: 1_000, rules: { promptAfterSessions: 2 }, subscribe: async () => undefined, onDismiss: (m: PushPromptMemory) => dismissed.push(m) });
      fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
      expect(dismissed).toEqual([{ sessions: 2, dismissedAt: 1_000 }]);
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('subscribes on turn on and never asks after a denied permission', async () => {
      let subscribed = 0;
      lib.mount('PushPrompt', { permission: 'default', memory: { sessions: 1 }, now: 0, subscribe: async () => void (subscribed += 1), onDismiss: () => undefined });
      fireEvent.click(screen.getByRole('button', { name: 'Turn on' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(subscribed).toBe(1);
      lib.cleanup();
      lib.mount('PushPrompt', { permission: 'denied', memory: { sessions: 9 }, now: 0, subscribe: async () => undefined, onDismiss: () => undefined });
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('asks Telegram for write access and reports the answer', async () => {
      const answers: boolean[] = [];
      const webApp = { requestWriteAccess: (cb: (allowed: boolean) => void) => cb(true) };
      lib.mount('TelegramWriteAccessAsk', { webApp, allowed: false, onResult: (a: boolean) => answers.push(a) });
      fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
      await waitFor(() => expect(answers).toEqual([true]));
      expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
    });
  });
}
