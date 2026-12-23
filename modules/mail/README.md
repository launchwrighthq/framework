# mail

Role: `ts` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

`@launchwrighthq/mail` sends email, renders templates, keeps an outbox and a suppression list, and
checks provider webhooks. Spec sections 1.6, 2.11.5 and 2.17 describe it.

## What it gives

| Part | Exports |
|---|---|
| Manager | `MAIL` token, `MailManager` with `driver(name?)`, `send(message, driver?, { tx? })`, `render()`, `inbound`, `templates`, `suppressions`, `outbox`, `onSent(hook)`, `onFailed(hook)` |
| Suppressions | `MailSuppressions` with `add`, `remove`, `get`, `blocked`, `list`, `fromEvents`; table `mailSuppressions` (`mail_suppressions`) |
| Outbox | `MailOutbox` with `define(kind, build)`, `enqueue`, `runDue`, `resend`, `get`, `list`, `purge(now?)`; table `mailOutbox` (`mail_outbox`); jobs `mail.outbox` and `mail.outbox.purge`. Every attempt of a row sends the idempotency key `mail-outbox-<row id>-<generation>` when the transport has the `idempotency` capability and the message has no key, so a retry after a late delivery sends once. A resend adds 1 to `generation`, so the provider sends the mail again. |
| Console | `@launchwrighthq/mail/console`: `mailConsole`, leaves `mail.read` and `mail.send` |
| Transports | `MailgunTransport`, `ResendTransport`, `RapidmailTransport`, `SmtpTransport`, `LogTransport`, `FakeTransport` |
| Templates | `MailRenderer`, `FileTemplates`, `TemplateVersions`, table `mailTemplates` (`mail_templates`) |
| Webhooks | `MailInbound` with `verify(driver, rawBody, headers)` and `extend()`; `NormalizedEvent` |
| User data | `mailUserDataHook` (`order` 70), `RECIPIENT_ERASED` (`mail.recipient.erased`) |
| Command | `lw mail preview <template>` (`commands/mail.command.mts`) |
| Events | `addressSuppressed`, `addressUnsuppressed`, `templatePublished`, `templateToggled` (`contracts/events/mail.json`). `MailSuppressions` and `TemplateVersions` emit each one through the kernel event bus after the change. An `add` that changes no row emits nothing. |
| Provider | `mailProvider`, config schema `mailConfig` |
| Testing | `@launchwrighthq/mail/testing`: `transportContract`, `FakeTransport` |

## Config keys

Section `mail`:

| Key | Type | Default | Meaning |
|---|---|---|---|
| `default` | string | `log` | The transport of `driver()` and `send()`. |
| `drivers.<name>` | map | `{}` | The config of each transport. Boot builds each one, so a missing key fails boot. |
| `from` | string | none | The From address of a message that has none, when the transport config has none. |
| `templates.dir` | string | `mail/templates` | The template folder. |
| `templates.theme` | string | `default` | The theme whose layouts `render()` uses. |
| `templates.layouts.<theme>` | string | `{}` | The layout folder of a theme. Theme `default` is built in. |
| `templates.fallbackLocale` | string | `en` | The last locale of each fallback chain. |
| `templates.cache` | boolean | `true` | Keep parsed files in memory. Set `false` while you edit templates. |
| `templates.overrides` | boolean | `true` | Read rows of `mail_templates`. Needs a `DB` binding. |
| `suppressions.enabled` | boolean | `true` | Check `mail_suppressions` on every `send`. Without a DB binding no check runs. |
| `outbox.enabled` | boolean | `false` | Schedule job `mail.outbox`. Needs the `queue` module (`mail.outbox.queue`). Mail loads `queue` through `optionalPeer` with the literal specifier of `src/services/peer-imports.mjs` and a local interface (`src/services/peers.mts`), so a project without it type-checks the mail sources. |
| `outbox.cron` | string | `* * * * *` | The cron (UTC) of `mail.outbox`. |
| `outbox.backoffMs` | number[] | `[60000, 300000, 900000, 3600000]` | The wait after each failed send. After the end of the list, the last wait repeats. |
| `outbox.maxAttempts` | number | `5` | The failed send that is final. |
| `outbox.leaseMs` | number | `300000` | A claimed row returns after this time, for a worker that died. |
| `outbox.batch` | number | `50` | The most rows of one run. |
| `outbox.retentionDays` | number | `30` | Job `mail.outbox.purge` deletes the `sent` and `failed` rows last changed more than this many days ago. A `pending` row stays. |
| `inbound.mailgun` | `{ signingKey, toleranceSeconds }` | none | The Mailgun HTTP webhook signing key. |
| `inbound.resend` | `{ secret, toleranceSeconds }` | none | The Svix secret of the Resend webhook, `whsec_...`. |
| `inbound.rapidmail` | `{ secret, toleranceSeconds }` | none | The secret of the rapidmail.work webhook endpoint, `whsec_...`. |

`toleranceSeconds` is 300 by default. A timestamp further from now fails with
`mail.inbound.expired`. Set 0 to turn the check off.

A missing transport key fails boot with `BootError` and the key `mail.drivers.<name>.<key>`, for
example `mail.drivers.mailgun.apiKey`.

The key `mailbox` fails boot with `config.key.unknown`. The module reads no inbox, so a project
reads its inbox with its own code.

## Transports

Every transport takes the same `MailMessage` (`from`, `to`, `cc`, `bcc`, `replyTo`, `subject`,
`html`, `text`, `headers`, `attachments`, `tags`, `idempotencyKey`, `providerOptions`). The checks
run before any request: an address with a line break, a reserved header or an empty subject fails
with `mail.message.invalid`. A message that uses an ability the transport lacks fails with
`mail.capability.missing`. Check `supports(cap)` first.

An attachment `contentType` is a media type such as `text/plain`, with optional parameters:
`text/plain; charset=utf-8`. A parameter value is a token or a quoted string. The value has 255
characters at most. A control character, a CR or an LF fails with `mail.message.invalid`.

| Driver | Config keys | Capabilities | Notes |
|---|---|---|---|
| `mailgun` | `apiKey`, `domain`, `region` (`us` or `eu`), `endpoint`, `from`, `timeoutMs` | attachments, headers, tags | `POST /v3/<domain>/messages`, multipart. Tags go as `v:<name>`. `messageId` is the Mailgun id without `<>`. |
| `resend` | `apiKey`, `endpoint`, `from`, `timeoutMs` | attachments, headers, tags, idempotency | `POST /emails`. |
| `rapidmail` | `apiKey`, `endpoint`, `from`, `timeoutMs`, `confirmMs` (25000), `confirmPollMs` (2500) | attachments, headers, tags, idempotency | rapidmail.work `POST /v1/emails` (not rapidmail.de). `to`, `cc` and `bcc` go as bare addresses. A 200 answer means only that the API took the email, so `send` reads `GET /v1/emails/:id` until an `email.queued`, `email.sent` or `email.delivered` event shows. An email still `failed` at the end of `confirmMs` throws `mail.transport.rejected` with code `submission_failed` (retryable). An email with no such event at the end (still `pending`) has not left, so it is not sent: it throws with code `unconfirmed` (retryable) and `context.messageId`, and the outbox retries the row. The outbox gives each row an `idempotencyKey`, so a retry of an email that left late sends nothing twice. A key without `emails:read` gives `providerMetadata.confirmed: 'unread'` and trusts the 200. `confirmMs: 0` skips the read. |
| `smtp` | `host`, `port`, `security` (`tls`, `starttls`, `none`), `user`, `pass`, `from`, `timeoutMs` | attachments, headers | nodemailer. Bcc goes into the envelope only. |
| `log` | `from`, `body` | all | Sends nothing. Writes one `mail.sent` line. The text part goes into the line only with `body: true`. In `local` and `test` the line holds the subject. In each other environment it holds `subjectLength`, because a subject can hold a sign-in code, and the first send writes one `mail.not_sent` warning. |
| `fake` | `from`, `capabilities`, `refuse` | all, or the listed ones | Keeps each message in `sent`. `failNext(error)` makes the next send throw. A send to an address of `refuse` fails as a refused recipient. |

The environment of the `log` transport comes from the config, which reads `LW_ENV`. A server without
`LW_ENV` counts as `local`, so its log holds the subjects. Set `LW_ENV` on each server.

Errors: `mail.transport.rejected` for a refusal and `mail.transport.unreachable` for no answer.
`context.status`, `context.code` and `context.retryable` (no answer, 429, 5xx, SMTP 4xx) say what
happened. The message holds only the status and the provider's error code, never body text.

`context.reason` is `recipient` when the provider refused the address of a recipient for good, so a
caller can ask the user for another address. Without it, the refusal has another cause or the driver
cannot tell:

| Driver | Sets `reason: 'recipient'` for |
|---|---|
| `mailgun` | An answer that says the `to` parameter is not a valid address. |
| `resend` | An answer that names an invalid `to` field. |
| `smtp` | A 5xx at `RCPT TO` for every recipient, with an enhanced status code of the classes 5.1 (without 5.1.7 and 5.1.8, which refuse the sender) and 5.2 (without 5.2.3, a message that is too long). An answer with no enhanced code, a policy refusal (5.7), a 4xx and a refusal after `DATA` set no reason. |
| `rapidmail` | Never: its answers do not name a refused recipient. |

`providerOptions.<driver>` merges into the request of that driver only, for example
`{ resend: { scheduled_at: '...' } }` or `{ mailgun: { 'o:tracking': 'no' } }`.

## Suppression list and unsubscribe

Table `mail_suppressions` holds one row per address, in lower case, with a reason: `bounce`,
`complaint`, `unsubscribe` or `manual`. With a DB binding, `send()` reads it before each send:

- A row of reason `bounce`, `complaint` or `manual` drops the address from `to`, `cc` and `bcc`.
- A row of reason `unsubscribe` drops the address only from a bulk message, that is a message
  with `unsubscribe`. A sign-in code still reaches an unsubscribed reader.
- With no `to` address left, `send()` throws `mail.recipient.suppressed` (`context.retryable` is
  false) and sends nothing.

`suppressions.add(address, reason, { source })` keeps one row per address. A reason that blocks
every message replaces `unsubscribe`, never the other way. `suppressions.fromEvents(events)` adds
the recipient of each `bounced` and `complained` event of `inbound.verify`:

```ts
const events = await mail.inbound.verify('rapidmail', rawBody, headers);
await mail.suppressions.fromEvents(events);
```

A bulk message names its unsubscribe link with `unsubscribe: { url, oneClick? }`. The message
gets `List-Unsubscribe: <url>` and, unless `oneClick` is false, `List-Unsubscribe-Post:
List-Unsubscribe=One-Click` (RFC 8058). The URL must be https. The transport needs the capability
`headers`.

`onSent(hook)` adds a hook that runs after each send that worked, with
`{ message, result, template?, tx? }`. A hook that throws is logged as `mail.sent_hook.failed`. The
send stays sent, so a caller never sends it twice.

`onFailed(hook)` adds a hook that runs after each send that the transport refused or could not
make, with `{ message, error, code?, status?, template?, tx? }`. `code` is the error code, such as
`mail.transport.rejected`, and `status` is `context.status` of the error (the SMTP or HTTP status,
0 for no answer). A hook that throws is logged as `mail.failed_hook.failed`. Then `send` throws the
transport error. A message that the suppression list stops runs no hook.

`send(message, driver, { tx })` gives the caller's transaction to the suppression check and to
each hook, so a hook writes its row in that transaction. Without `tx` a hook gets none. On the
embedded PGlite a second handle waits for the open transaction, so a send inside a transaction
passes `tx`:

```ts
await db.transaction(async (tx) => {
  await mail.send({ to, subject, text }, undefined, { tx });
});
```

## Outbox

The outbox sends a mail after the caller's transaction commits, and builds the message at send
time. A module defines a kind once and writes rows in its own transaction:

```ts
mail.outbox.define('billing.invoice', async (row) => ({
  to: row.recipient,
  template: 'invoice',
  locale: 'en',
  vars: { url: await mintDownloadLink(row.payload.invoiceId) },
}));

await db.transaction(async (tx) => {
  await invoices.markPaid(tx, id);
  await mail.outbox.enqueue('billing.invoice', { invoiceId: id }, { recipient: email, tx, dedupeKey: `invoice:${id}` });
});
```

- Job `mail.outbox` (config `outbox.enabled`, every minute) claims up to `outbox.batch` due rows
  with `SKIP LOCKED`, runs `build(row)` and sends. The claim moves `available_at` by `leaseMs`.
- A failed send waits 1, 5, 15 and 60 minutes (`outbox.backoffMs`, then the last wait again). The
  failure number `outbox.maxAttempts` (5) is final: the row is `failed`. An error with
  `context.retryable: false`, a suppressed recipient, an invalid message or an unknown kind fails
  the row at once.
- `last_error` holds the error code and the provider code, never a provider message.
- Job `mail.outbox.purge` (config `outbox.enabled`, daily at 03:53 UTC) deletes the `sent` and
  `failed` rows last changed more than `outbox.retentionDays` (30) days ago, 1,000 rows per
  statement. The scheduler leader dispatches it, so one replica runs it.
- `enqueue` with a `dedupeKey` that a row holds adds no row and gives null.
- `enqueue` with `userId` stores the user that the mail goes to (see User data).
- `resend(id)` puts a row back to `pending` with no failed sends and adds 1 to `generation`.
  The automatic retries of one generation send one idempotency key. A resend sends a new key,
  because a provider answers a repeated key in its window (24 hours at Resend and rapidmail)
  with the first result and sends nothing.

The console extension `mailConsole` (`@launchwrighthq/mail/console`) has two routes under
`/v1/console`. A row view has no payload, because a payload can hold a one-time token.

| Route id | Method | Path | Leaf |
|---|---|---|---|
| `console.mail.outbox.list` | `GET` | `/mail/outbox?state=&kind=&page=&pageSize=` | `mail.read` |
| `console.mail.outbox.resend` | `POST` | `/mail/outbox/:id/resend` | `mail.send` |

The console sees the rows of the actor's tenant. In the default tenant it also sees the rows
without a tenant. A row of another tenant gives 404 `mail.outbox.not-found`. A resend writes the
audit row `mail.outbox.resend`.

## Templates

A file template is a folder `<templates.dir>/<templateId>/`:

```
welcome/
  template.mjml          the MJML body: elements that go inside <mj-column>
  messages/en.json       { "subject": "Welcome, {name}", "preheader": "...", "heading": "Hello {name}" }
  messages/de.json       a missing key falls back to English
  template.json          optional: { "layout": "base" }
  text.txt               optional: the text part; else text made from the HTML
  preview.json           optional: sample variables for lw mail preview
```

- `{{ t.<key> }}` puts a message, formatted as ICU with the variables. `{{ v.<path> }}` puts a
  variable. Both are HTML-escaped in MJML and kept as they are in `text.txt`.
- A layout is `<layout folder>/<name>.mjml`. It also has `{{ content }}` (the body), `{{ subject }}`,
  `{{ preheader }}`, `{{ locale }}` and `{{ dir }}` (`rtl` or `ltr`).
- The layout comes from the folder of the theme, then from the built-in `default` theme
  (`ts/layouts/default/base.mjml`). An unknown theme fails with `mail.theme.unknown`.
- A message key falls back along the locale chain: `pt-BR`, `pt`, then `en`.
- A module adds its own template folder with `mail.addTemplateDir(dir)` (auth adds
  `auth.magic-link`, `auth.email-otp` and `auth.email-code-link`). The project folder `templates.dir` comes first, so a
  project file of the same id replaces the whole module template.
- MJML 5 compiles in strict mode with `mj-include` off.
- Errors: `mail.template.unknown`, `mail.template.message`, `mail.template.var`,
  `mail.template.placeholder`, `mail.template.mjml`, `mail.layout.unknown`.

Table `mail_templates` holds versioned overrides. `mail.templates.publish(id, parts, { tenantId })`
stores version N + 1. The newest active row wins: a row of the tenant, then a row with
`tenant_id` NULL, then the project files, then the module files. A row replaces `body`, `layout` and `text` when it has them.
Its messages come first, key by key, and the file messages fill the rest. `setActive(id, version,
false)` turns a version off. `renderer.check(id, { parts })` checks a draft before you publish it.

`lw mail preview <template> [--locale de] [--theme t --layouts dir] [--dir d] [--vars f.json] [--out f.html]`
writes the HTML to `.lw/mail-preview/<template>.<locale>.html`.

## Webhook events

`mail.inbound.verify(driver, rawBody, headers)` checks the signature of one webhook request and
gives `NormalizedEvent[]`: `{ type, messageId, at, driver, recipient?, url?, reason?, eventId? }`.
`type` is `delivered`, `bounced`, `complained`, `opened` or `clicked`. Other provider events give
an empty list. `messageId` is the `messageId` that `send()` of the same provider gave. Give the raw
body bytes. A parsed and re-serialised body fails the Resend and rapidmail checks.

| Driver | Scheme |
|---|---|
| `mailgun` | JSON body. `signature.signature` is the hex HMAC-SHA256 of `timestamp + token` under the signing key. `failed` with severity `permanent` is `bounced`; a temporary failure gives no event. |
| `resend` | Svix: headers `svix-id`, `svix-timestamp`, `svix-signature`. Each `v1,<base64>` is a candidate HMAC-SHA256 of `<id>.<timestamp>.<body>` under the base64 part of the `whsec_` secret. |
| `rapidmail` | Header `Rapidmail-Signature: t=<unix seconds>,v1=<hex>`, where `v1` is the hex HMAC-SHA256 of `<t>.<body>` under the whole `whsec_` secret. The body is `{ event, delivery, at, email }`. `email.id` is the message id; `delivery` is the event id. |

Each compare uses `safeEqual`. Errors: `mail.inbound.unconfigured`, `mail.inbound.signature`,
`mail.inbound.expired`, `mail.inbound.payload`. Drop repeats by `eventId`. A project adds a
provider with `mail.inbound.extend(name, verifier)`.

## Python

The module has no Python package. A Python module that needs a mail emits a registered event. A
TS module listens to the event and writes the outbox row.

## Example

```ts
import { createApp } from '@launchwrighthq/kernel';
import { dbProvider } from '@launchwrighthq/db';
import { MAIL, mailProvider } from '@launchwrighthq/mail';

const app = createApp({
  providers: [dbProvider, mailProvider],
  config: {
    db: { url: dbUrl },
    mail: {
      default: 'resend',
      from: 'App <noreply@example.com>',
      drivers: { resend: { apiKey: resendKey }, rapidmail: { apiKey: rapidmailKey } },
      inbound: { resend: { secret: resendWebhookSecret } },
    },
  },
});
await app.boot();
const mail = app.get(MAIL);

// Render a template and send it through the default transport.
await mail.send({ template: 'welcome', locale: 'de', vars: { name: 'Ada', count: 2, url }, to: 'ada@example.com' });

// A named transport, with an idempotency key.
await mail.send({ to: 'ada@example.com', subject: 'Receipt', text: 'Paid.', idempotencyKey: 'order-42' }, 'rapidmail');

// A webhook route gives the raw body.
const events = await mail.inbound.verify('resend', rawBody, request.headers);
```

## User data

`mail_outbox` keys rows by the address in `recipient`. A caller can also name the user with
`enqueue(..., { userId })`, which fills the nullable column `user_id`. `recipient` and `payload`
are personal columns. When `auth` binds `USER_DATA`, boot registers `mailUserDataHook`. The
erasure of `auth` reads the emails of the user before it wipes them, and gives them to the hook.
The hook matches the rows whose `user_id` is the user, and the rows whose recipient is one of
those emails, bare or as `Name <address>`, in upper or lower case, in the user's tenant or without
a tenant and without a `user_id`:

- `erase` sets each `pending` row to `failed` with `last_error` `mail.recipient.erased`, so no
  mail goes out. Then it hashes `recipient` and sets `payload` to the JSON `null` in each row.
- `export` gives those rows without `payload`, because a payload can hold a one-time token.
- A row of another tenant names another account, and the hook leaves it.
- A row without a tenant whose `user_id` names another user stays, because a user of another
  tenant can hold the same address. Set `userId` on a mail without a tenant to keep it apart.

Job `mail.outbox.purge` deletes the old `sent` and `failed` rows (see Outbox).
`mail_suppressions` keeps an address on purpose: it stops each later send to that address.

## Tests

- `ts/tests/contract/transport.test.mts` runs the transport suite on `fake`, `log`, `mailgun`,
  `resend`, `rapidmail` (recorded answers in `fixtures/<provider>/`) and `smtp` (an
  `smtp-server` in the test process).
- `ts/tests/unit/services/inbound.test.mts` checks the Svix example vector of the Svix documentation.
- No test outside `ts/tests/live/` calls a live service or needs a credential.
- `ts/tests/live/` holds the live checks. The keys come from `.env.live`.
  `pnpm lw-test --live resend --target local` sends the `welcome` template in `de` to the test
  inbox `MAIL_LIVE_INBOX` from a verified Resend domain, and one bounce to `bounced@resend.dev`. It reads both
  events through `GET /emails/:id`. `--live rapidmail` sends the same email from `RAPIDMAIL_FROM`
  to `MAIL_LIVE_INBOX`. Each run writes its ids to
  `.lw/live-evidence/<provider>.json`.

## Links

- Reference: [mail](../../docs/site/reference/modules/mail.md).
- Guide: [Mail](../../docs/site/digging-deeper/mail.md).
