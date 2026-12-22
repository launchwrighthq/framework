// Reads the state of one bot from Telegram: `getMe` for the BotFather checklist and
// `getWebhookInfo` for the webhook. It changes nothing.
import type { BotApi } from '../../engine/services/api.mts';
import type { TgBotInfo, TgWebhookInfo } from '../../engine/services/types.mts';
import type { ReceiptStates } from './setup/wanted.mts';
import { BOTFATHER_ROWS, type ChecklistItem, checklistFor, type ChecklistRow, unknownChecklistKeys } from './checklist.mts';

export interface BotInspection {
  me: TgBotInfo;
  webhook: TgWebhookInfo;
  /** The checklist rows that `want` names, in the order of the rows. */
  checklist: ChecklistItem[];
  /** The keys of `want` that no row knows. */
  unknownKeys: string[];
}

/**
 * Reads `getMe` and `getWebhookInfo` of one bot. `want` is config `telegram.bots.<name>.checklist`.
 * `receipts` gives the setup receipt of the bot with the username that `getMe` answers.
 */
export async function inspectBot(
  api: Pick<BotApi, 'getMe' | 'getWebhookInfo'>,
  want: Readonly<Record<string, boolean>> = {},
  rows: readonly ChecklistRow[] = BOTFATHER_ROWS,
  receipts: (username: string) => Promise<ReceiptStates> = async () => ({}),
): Promise<BotInspection> {
  const [me, webhook] = await Promise.all([api.getMe(), api.getWebhookInfo()]);
  return { me, webhook, checklist: checklistFor(me, want, rows, await receipts(me.username)), unknownKeys: unknownChecklistKeys(want, rows) };
}
