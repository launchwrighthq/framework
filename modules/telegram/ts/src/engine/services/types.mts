// The Bot API types that the engine reads and writes. They are own types, so no client library
// fixes the Bot API version. Each type holds the fields used here; Telegram adds fields freely, so
// every object also allows more keys.

export interface TgUser {
  id: number;
  is_bot?: boolean;
  first_name?: string;
  last_name?: string;
  username?: string;
  language_code?: string;
  is_premium?: boolean;
  [key: string]: unknown;
}

export type ChatType = 'private' | 'group' | 'supergroup' | 'channel';

export interface TgChat {
  id: number;
  type: ChatType;
  title?: string;
  username?: string;
  [key: string]: unknown;
}

export interface TgMessageEntity {
  type: string;
  offset: number;
  length: number;
  [key: string]: unknown;
}

export interface TgSuccessfulPayment {
  currency: string;
  total_amount: number;
  invoice_payload: string;
  telegram_payment_charge_id: string;
  provider_payment_charge_id?: string;
  subscription_expiration_date?: number;
  is_recurring?: boolean;
  is_first_recurring?: boolean;
  [key: string]: unknown;
}

export interface TgMessage {
  message_id: number;
  date: number;
  chat: TgChat;
  from?: TgUser;
  text?: string;
  caption?: string;
  entities?: TgMessageEntity[];
  successful_payment?: TgSuccessfulPayment;
  refunded_payment?: Record<string, unknown>;
  web_app_data?: { data: string; button_text: string };
  [key: string]: unknown;
}

export interface TgCallbackQuery {
  id: string;
  from: TgUser;
  message?: TgMessage;
  inline_message_id?: string;
  chat_instance?: string;
  data?: string;
  [key: string]: unknown;
}

export interface TgPreCheckoutQuery {
  id: string;
  from: TgUser;
  currency: string;
  total_amount: number;
  invoice_payload: string;
  [key: string]: unknown;
}

/** Bot API 9.6 `ManagedBotUpdated`: the account that created or now owns `bot`. */
export interface TgManagedBotUpdated {
  user: TgUser;
  bot: TgUser;
  [key: string]: unknown;
}

export interface TgChatMemberUpdated {
  chat: TgChat;
  from: TgUser;
  date: number;
  old_chat_member: { status: string; user: TgUser };
  new_chat_member: { status: string; user: TgUser };
  [key: string]: unknown;
}

/** Bot API `BotSubscriptionUpdated`: the payment subscription of `user` to this bot changed. */
export interface TgBotSubscriptionUpdated {
  user: TgUser;
  invoice_payload: string;
  /** `active`: the user turned a canceled subscription on again. `failed`: its payment failed. */
  state: 'canceled' | 'active' | 'failed' | (string & {});
  [key: string]: unknown;
}

export interface TgUpdate {
  update_id: number;
  message?: TgMessage;
  edited_message?: TgMessage;
  channel_post?: TgMessage;
  edited_channel_post?: TgMessage;
  callback_query?: TgCallbackQuery;
  inline_query?: Record<string, unknown> & { id: string; from: TgUser; query: string };
  pre_checkout_query?: TgPreCheckoutQuery;
  my_chat_member?: TgChatMemberUpdated;
  chat_member?: TgChatMemberUpdated;
  managed_bot?: TgManagedBotUpdated;
  subscription?: TgBotSubscriptionUpdated;
  [key: string]: unknown;
}

/** The kinds of update that the router knows: the update fields other than `update_id`. */
export const UPDATE_KINDS = [
  'message',
  'edited_message',
  'channel_post',
  'edited_channel_post',
  'callback_query',
  'inline_query',
  'chosen_inline_result',
  'shipping_query',
  'pre_checkout_query',
  'purchased_paid_media',
  'poll',
  'poll_answer',
  'my_chat_member',
  'chat_member',
  'chat_join_request',
  'chat_boost',
  'removed_chat_boost',
  'message_reaction',
  'message_reaction_count',
  'business_connection',
  'business_message',
  'edited_business_message',
  'deleted_business_messages',
  'managed_bot',
  'subscription',
] as const;
export type UpdateKind = (typeof UPDATE_KINDS)[number];

/** The kind of an update: its first known field. `unknown` for a field that this list lacks. */
export function updateKind(update: TgUpdate): UpdateKind | 'unknown' {
  for (const kind of UPDATE_KINDS) if (update[kind] !== undefined) return kind;
  return 'unknown';
}

/** The color of a button: `danger` is red, `success` is green, `primary` is blue. */
export type ButtonStyle = 'danger' | 'success' | 'primary';

/** The `parse_mode` of a text. */
export type ParseMode = 'HTML' | 'MarkdownV2' | 'Markdown';

/** The Bot API `SwitchInlineQueryChosenChat`. */
export interface SwitchInlineQueryChosenChat {
  query?: string;
  allow_user_chats?: boolean;
  allow_bot_chats?: boolean;
  allow_group_chats?: boolean;
  allow_channel_chats?: boolean;
}

export interface InlineKeyboardButton {
  text: string;
  style?: ButtonStyle;
  callback_data?: string;
  url?: string;
  web_app?: { url: string };
  switch_inline_query?: string;
  switch_inline_query_current_chat?: string;
  switch_inline_query_chosen_chat?: SwitchInlineQueryChosenChat;
  pay?: boolean;
  copy_text?: { text: string };
}

export interface InlineKeyboardMarkup {
  inline_keyboard: InlineKeyboardButton[][];
}

export interface KeyboardButton {
  text: string;
  style?: ButtonStyle;
  request_contact?: boolean;
  request_location?: boolean;
  web_app?: { url: string };
}

export interface ReplyKeyboardMarkup {
  keyboard: KeyboardButton[][];
  resize_keyboard?: boolean;
  one_time_keyboard?: boolean;
  is_persistent?: boolean;
  input_field_placeholder?: string;
}

export type ReplyMarkup = InlineKeyboardMarkup | ReplyKeyboardMarkup | { remove_keyboard: true } | { force_reply: true; input_field_placeholder?: string };

export interface BotCommand {
  command: string;
  description: string;
}

/** A `BotCommandScope` of the Bot API. */
export type BotCommandScope =
  | { type: 'default' }
  | { type: 'all_private_chats' }
  | { type: 'all_group_chats' }
  | { type: 'all_chat_administrators' }
  | { type: 'chat'; chat_id: number | string }
  | { type: 'chat_administrators'; chat_id: number | string }
  | { type: 'chat_member'; chat_id: number | string; user_id: number };

export interface TgBotInfo extends TgUser {
  is_bot: true;
  username: string;
  can_join_groups?: boolean;
  can_read_all_group_messages?: boolean;
  supports_inline_queries?: boolean;
  can_connect_to_business?: boolean;
  has_main_web_app?: boolean;
}

export interface TgWebhookInfo {
  url: string;
  has_custom_certificate: boolean;
  pending_update_count: number;
  ip_address?: string;
  last_error_date?: number;
  last_error_message?: string;
  max_connections?: number;
  allowed_updates?: string[];
  [key: string]: unknown;
}

export type MenuButton = { type: 'commands' } | { type: 'default' } | { type: 'web_app'; text: string; web_app: { url: string } };

/** A file to upload in a multipart request (a photo, a document). */
export interface InputFile {
  readonly kind: 'input-file';
  readonly bytes: Uint8Array;
  readonly filename: string;
  readonly contentType: string;
}

/** Wraps bytes as a file for a multipart upload. */
export function inputFile(bytes: Uint8Array, filename: string, contentType = 'application/octet-stream'): InputFile {
  return { kind: 'input-file', bytes, filename, contentType };
}

/**
 * A new profile photo of a bot (Bot API `InputProfilePhoto`): a static JPG, or an animated MPEG4
 * with the second of the frame that stands as the static photo. Telegram takes only a new upload.
 */
export type InputProfilePhoto = { type: 'static'; photo: InputFile } | { type: 'animated'; animation: InputFile; mainFrameTimestamp?: number };

export function isInputFile(value: unknown): value is InputFile {
  return typeof value === 'object' && value !== null && (value as { kind?: unknown }).kind === 'input-file';
}
