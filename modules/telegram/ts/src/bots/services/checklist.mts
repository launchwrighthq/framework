// The BotFather checklist as data: the settings that no Bot API method changes. `getMe` reads some
// of them. The receipt of `lw tg setup` proves the others. A row that neither reads is a manual step.
import type { TgBotInfo } from '../../engine/services/types.mts';
import type { SetupStepName } from './setup/receipt.mts';
import type { ReceiptStates } from './setup/wanted.mts';
import { COMMANDS, MENU_PATHS } from './setup/wording.mts';

export interface ChecklistRow {
  key: string;
  /** The row's name in `lw tg checklist`. */
  label: string;
  /** BotFather's menu items, in order. */
  path: readonly string[];
  /** Reads the setting from `getMe`. */
  read?: (me: TgBotInfo) => boolean;
  /** The setup step whose receipt proves a value that `getMe` does not hold. */
  step?: SetupStepName;
}

export const BOTFATHER_ROWS: readonly ChecklistRow[] = [
  { key: 'mainMiniApp', label: 'Main Mini App', path: MENU_PATHS.mainMiniApp, read: (me) => me.has_main_web_app === true, step: 'main-app' },
  { key: 'inlineMode', label: 'Inline mode', path: MENU_PATHS.inlineMode, read: (me) => me.supports_inline_queries === true },
  { key: 'groups', label: 'Allow groups', path: MENU_PATHS.groups, read: (me) => me.can_join_groups === true },
  { key: 'groupPrivacy', label: 'Group privacy', path: MENU_PATHS.groupPrivacy, read: (me) => me.can_read_all_group_messages !== true },
  { key: 'businessMode', label: 'Business mode', path: MENU_PATHS.businessMode, read: (me) => me.can_connect_to_business === true },
  { key: 'descriptionPicture', label: 'Description picture', path: MENU_PATHS.descriptionPicture, step: 'description-picture' },
  { key: 'splashScreen', label: 'Splash screen', path: MENU_PATHS.splashScreen, step: 'splash' },
  { key: 'mediaPreviews', label: 'Media previews', path: MENU_PATHS.mediaPreviews, step: 'previews' },
  { key: 'privacyLink', label: 'Privacy policy', path: MENU_PATHS.privacyLink, step: 'privacy-link' },
  { key: 'namedApp', label: 'Named Mini App', path: [COMMANDS.newApp], step: 'app' },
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
  /** The time of the setup receipt that proves the row. */
  receiptAt?: string;
}

/** The status of a row that is on when it is done: what `getMe` says, then what the receipt says. */
function rowState(row: ChecklistRow, me: TgBotInfo, wanted: boolean, receipts: ReceiptStates): Pick<ChecklistItem, 'actual' | 'status' | 'receiptAt'> {
  const receipt = wanted && row.step ? receipts[row.step] : undefined;
  const actual = row.read?.(me);
  const read = actual === undefined ? {} : { actual };
  if (actual !== undefined && actual !== wanted) return { ...read, status: 'todo' };
  if (receipt === undefined) return { ...read, status: actual === undefined ? 'manual' : 'done' };
  return receipt.state === 'changed' ? { ...read, status: 'todo' } : { ...read, status: 'done', receiptAt: receipt.at };
}

/**
 * The checklist of one bot. `want` is config `telegram.bots.<name>.checklist`: row key to on or
 * off. Only the rows named there are in the list, in the order of `BOTFATHER_ROWS`. A setup that
 * config changed after the receipt is to do again.
 */
export function checklistFor(me: TgBotInfo, want: Readonly<Record<string, boolean>>, rows: readonly ChecklistRow[] = BOTFATHER_ROWS, receipts: ReceiptStates = {}): ChecklistItem[] {
  return rows.flatMap((row) => {
    const wanted = want[row.key];
    return wanted === undefined ? [] : [{ key: row.key, label: row.label, path: row.path.join(' > '), want: wanted, ...rowState(row, me, wanted, receipts) }];
  });
}

/** The keys of the config that no row knows: a typo in config fails the command. */
export function unknownChecklistKeys(want: Readonly<Record<string, boolean>>, rows: readonly ChecklistRow[] = BOTFATHER_ROWS): string[] {
  return Object.keys(want).filter((k) => !rows.some((r) => r.key === k));
}
