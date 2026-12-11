// The tables of `mail`.
//
// `mail_templates` holds versioned overrides of the file templates. A row replaces the body,
// layout or text of the file template, and its messages come before the file messages, key by key.
// `tenant_id` is nullable: NULL is an override for every tenant, so this table uses a plain uuid
// column, not `col.tenantId()` (NOT NULL). The template store filters on
// `tenant_id IS NULL OR tenant_id = <tenant>` and prefers the tenant row.
import { col, table } from '@launchwrighthq/db';
import { index, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

/** Locale to message key to ICU message. */
export type TemplateMessages = Record<string, Record<string, string>>;

export const mailTemplates = table(
  'mail',
  'templates',
  {
    id: col.id(),
    /** NULL: the override applies in every tenant. */
    tenantId: uuid(),
    templateId: col.text(),
    /** 1, 2, 3 ... per template id and tenant. */
    version: col.integer(),
    /** NULL: the layout of the file template. */
    layout: col.text().nullable(),
    /** MJML body. NULL: the body of the file template. */
    body: col.text().nullable(),
    /** Text part with placeholders. NULL: the text of the file template, else text made from the HTML. */
    text: col.text().nullable(),
    messages: col.json<TemplateMessages>().default({}),
    /** Only an active row overrides. The newest active version wins. */
    active: col.bool().default(true),
    createdBy: col.text().nullable(),
    createdAt: col.createdAt(),
  },
  (t) => [uniqueIndex().on(t.templateId, t.tenantId, t.version), index().on(t.templateId)],
);

/** Why an address is on the suppression list. */
export type SuppressionReason = 'bounce' | 'complaint' | 'unsubscribe' | 'manual';

/**
 * The suppression list. Every send checks it. A row of reason `bounce`,
 * `complaint` or `manual` blocks every message to the address. A row of reason `unsubscribe`
 * blocks only a bulk message, that is a message with an `unsubscribe` link.
 */
export const mailSuppressions = table(
  'mail',
  'suppressions',
  {
    id: col.id(),
    /** The address in lower case. */
    address: col.text(),
    /** `bounce`, `complaint`, `unsubscribe` or `manual`. */
    reason: col.text(),
    /** Where the row came from, for example `rapidmail:<event id>` or an operator id. */
    source: col.text().nullable(),
    createdAt: col.createdAt(),
  },
  (t) => [uniqueIndex().on(t.address)],
);

/** The states of an outbox row. `pending` changes to `sent` or `failed`. A resend puts a row back to `pending`. */
export type OutboxState = 'pending' | 'sent' | 'failed';

/**
 * The mail outbox. A row names a `kind` and its `payload`. The `build(row)` hook
 * of the kind makes the message at send time, so a one-time token is minted only when the mail
 * goes out. A failed send waits 1, 5, 15 and 60 minutes, then the row is `failed`.
 */
export const mailOutbox = table(
  'mail',
  'outbox',
  {
    id: col.id(),
    /** NULL: a mail without a tenant. */
    tenantId: uuid(),
    /**
     * The user that the mail goes to, when the caller names one. The erasure of another user with
     * the same address keeps a row without a tenant that names its user.
     */
    userId: col.text().nullable(),
    kind: col.text(),
    payload: col.json<Record<string, unknown>>().personal().default({}),
    /** The recipient, for the console list. The `build` hook gives the real message. */
    recipient: col.text().personal(),
    /** A caller key: a second `enqueue` with the same key adds no row. */
    dedupeKey: col.text().nullable(),
    /** `pending`, `sent` or `failed`. */
    state: col.text().default('pending'),
    /** Failed sends of the current run. A resend sets it to 0. */
    attempts: col.integer().default(0),
    /** The resend count. The idempotency key `mail-outbox-<id>-<generation>` changes with each resend. */
    generation: col.integer().default(0),
    /** The earliest send time: now, or a retry time. */
    availableAt: col.timestamp(),
    sentAt: col.timestamp().nullable(),
    messageId: col.text().nullable(),
    driver: col.text().nullable(),
    /** An error code, never a provider message. */
    lastError: col.text().nullable(),
    createdAt: col.createdAt(),
    updatedAt: col.updatedAt(),
  },
  (t) => [uniqueIndex().on(t.dedupeKey), index().on(t.state, t.availableAt), index().on(t.createdAt)],
);

/** Every table of the module, for `createTables` in tests. */
export const mailTables = [mailTemplates, mailSuppressions, mailOutbox];
