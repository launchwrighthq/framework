// The BotFather checklist as data: the settings that no Bot API method changes. `getMe` reads some
// of them, so those rows show done or to do from Telegram; the others stay manual steps.
import type { TgBotInfo } from '../../engine/services/types.mts';

export interface ChecklistRow {
  key: string;
  /** The row's name in `lw tg checklist`. */
  label: string;
  /** BotFather's menu items, in order. */
  path: readonly string[];
  /** Reads the setting from `getMe`. Absent: a manual step. */
  read?: (me: TgBotInfo) => boolean;
}

export const BOTFATHER_ROWS: readonly ChecklistRow[] = [
  { key: 'mainMiniApp', label: 'Main Mini App', path: ['Bot Settings', 'Configure Mini App', 'Enable Mini App'], read: (me) => me.has_main_web_app === true },
  { key: 'inlineMode', label: 'Inline mode', path: ['Bot Settings', 'Inline Mode'], read: (me) => me.supports_inline_queries === true },
  { key: 'groups', label: 'Allow groups', path: ['Bot Settings', 'Allow Groups?'], read: (me) => me.can_join_groups === true },
  { key: 'groupPrivacy', label: 'Group privacy', path: ['Bot Settings', 'Group Privacy'], read: (me) => me.can_read_all_group_messages !== true },
  { key: 'businessMode', label: 'Business mode', path: ['Bot Settings', 'Business Mode'], read: (me) => me.can_connect_to_business === true },
  { key: 'descriptionPicture', label: 'Description picture', path: ['Edit Bot', 'Edit Description Picture'] },
  { key: 'splashScreen', label: 'Splash screen', path: ['Bot Settings', 'Configure Mini App', 'Configure Splash Screen'] },
  { key: 'mediaPreviews', label: 'Media previews', path: ['Edit Bot', 'Edit Media Previews'] },
];

export type ChecklistStatus = 'done' | 'todo' | 'manual';

export interface ChecklistItem {
  key: string;
  label: string;
  path: string;
  /** What the project wants: on (true) or off (false). */
  want: boolean;
  /** What `getMe` says, for a row that it reads. */
  actual?: boolean;
  status: ChecklistStatus;
}

/**
 * The checklist of one bot. `want` is config `telegram.bots.<name>.checklist`: row key to on or
 * off. Only the rows named there are in the list, in the order of `BOTFATHER_ROWS`.
 */
export function checklistFor(me: TgBotInfo, want: Readonly<Record<string, boolean>>, rows: readonly ChecklistRow[] = BOTFATHER_ROWS): ChecklistItem[] {
  const out: ChecklistItem[] = [];
  for (const row of rows) {
    const wanted = want[row.key];
    if (wanted === undefined) continue;
    const path = row.path.join(' > ');
    if (!row.read) {
      out.push({ key: row.key, label: row.label, path, want: wanted, status: 'manual' });
      continue;
    }
    const actual = row.read(me);
    out.push({ key: row.key, label: row.label, path, want: wanted, actual, status: actual === wanted ? 'done' : 'todo' });
  }
  return out;
}

/** The keys of the config that no row knows: a typo in config fails the command. */
export function unknownChecklistKeys(want: Readonly<Record<string, boolean>>, rows: readonly ChecklistRow[] = BOTFATHER_ROWS): string[] {
  return Object.keys(want).filter((k) => !rows.some((r) => r.key === k));
}
