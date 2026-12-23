---
title: Mail
sources:
  - modules/mail/README.md
  - modules/mail/module.toml
  - modules/mail/env.toml
  - modules/mail/ts/src/config.mts
  - modules/mail/ts/src/tokens.mts
  - modules/mail/ts/src/provider.mts
  - modules/mail/ts/src/services/manager.mts
  - modules/mail/ts/src/services/outbox.mts
  - modules/mail/ts/src/services/peers.mts
  - modules/mail/ts/src/services/user-data-hook.mts
  - modules/mail/ts/src/jobs/outbox-purge.job.mts
  - modules/mail/ts/src/services/suppressions.mts
  - modules/mail/ts/src/services/inbound.mts
  - modules/mail/ts/src/services/render.mts
  - modules/mail/ts/src/services/templates.mts
  - modules/mail/ts/src/drivers/transport/contract.mts
  - modules/mail/ts/src/drivers/transport/fake.mts
  - modules/mail/ts/src/commands/mail.command.mts
  - modules/mail/ts/src/testing/index.mts
  - modules/mail/ts/src/console/index.mts
  - modules/mail/ts/src/console/services/mail.page.tsx
synced:
  commit: 2f1370342
  hash: sha256:7473178337976444dd3888d975181036acc26694d1f28e6a39a628fae8ecd775
---

# Mail

- [Introduction](#introduction)
- [Adding the Module](#adding-the-module)
- [Configuration](#configuration)
  - [Choosing a Transport](#choosing-a-transport)
- [Sending Mail](#sending-mail)
  - [Attachments, Tags and Headers](#attachments-tags-and-headers)
  - [Idempotency](#idempotency)
  - [Send Errors](#send-errors)
- [Templates](#templates)
  - [Layouts and Locales](#layouts-and-locales)
  - [Previewing a Template](#previewing-a-template)
  - [Overrides in the Database](#overrides-in-the-database)
- [Suppressions and Unsubscribe](#suppressions-and-unsubscribe)
- [The Mail Outbox](#the-mail-outbox)
- [Mailboxes](#mailboxes)
- [Webhook Events](#webhook-events)
- [Mail From Python](#mail-in-python)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The `mail` module sends email through a provider, renders templates, keeps an outbox and a
suppression list, and checks the webhooks of the provider. Your code builds a message once, and the
config picks the provider: Mailgun, Resend, rapidmail.work, SMTP, a log line or a fake. The module
has the role `ts` and no Python package. This page sends a "new episode" mail to the subscribers of
the `podcasts` project, first as plain text and then from a template in two locales.

## Adding the Module {#adding-the-module}

```bash
lw add mail
```

`lw add` adds the modules that `mail` requires, `kernel` and `db`. It writes the entry
`modules.mail` in `launchwright.config.ts` and merges the env keys of the module into `env.toml`:
`MAILGUN_API_KEY`, `MAILGUN_DOMAIN`, `RESEND_API_KEY` and `RAPIDMAIL_API_KEY`. `MAILGUN_API_KEY`
and `RESEND_API_KEY` go to the `api` app and to the `status` app, whose status drivers read them.
Remove the keys of a provider that you do not use. Run `lw db schema`,
`lw db diff mail` and `lw db migrate` to create the tables `mail_templates`, `mail_suppressions`
and `mail_outbox`.

## Configuration {#configuration}

The config section is `mail`. `default` names the transport, and `from` is the sender of a message
that has none. The `podcasts` project sends through Resend:

```ts
import { defineConfig } from '@launchwrighthq/kernel';

export default defineConfig({
  name: 'podcasts',
  modules: {
    db: {},
    mail: {
      default: 'resend',
      from: 'Podcasts <noreply@podcasts.example>',
      drivers: { resend: { apiKey: process.env['RESEND_API_KEY'] } },
    },
  },
});
```

The default transport is `log`. It sends nothing and writes one `mail.sent` line, so a new project
runs without a provider. In `local` and `test` the line holds the subject, so you can read a sign-in
code there. In each other environment it holds only the length of the subject, and the first send
writes one `mail.not_sent` warning. The environment is `LW_ENV`, and a process without it counts as
`local`. Set `LW_ENV` on each server, else its log holds the subjects. Boot builds each configured transport. A missing key fails the boot with
`BootError` that names it, for example `mail.drivers.mailgun.apiKey`.

### Choosing a Transport {#choosing-a-transport}

| Driver | Config keys | Capabilities |
|---|---|---|
| `mailgun` | `apiKey`, `domain`, `region` (`us` or `eu`), `endpoint`, `from`, `timeoutMs` | attachments, headers, tags |
| `resend` | `apiKey`, `endpoint`, `from`, `timeoutMs` | attachments, headers, tags, idempotency |
| `rapidmail` | `apiKey`, `endpoint`, `from`, `timeoutMs`, `confirmMs`, `confirmPollMs` | attachments, headers, tags, idempotency |
| `smtp` | `host`, `port`, `security` (`tls`, `starttls`, `none`), `user`, `pass`, `from`, `timeoutMs` | attachments, headers |
| `log` | `from`, `body` | all |
| `fake` | `from`, `capabilities` | all, or the ones you list |

A message that uses an ability that the transport lacks fails with `mail.capability.missing`
before any request. Check `mail.driver().supports('tags')` first when the transport can change.
`providerOptions.<driver>` merges into the request of that driver only, for example
`{ resend: { scheduled_at: '...' } }`.

## Sending Mail {#sending-mail}

The token `MAIL` gives the `MailManager`. `send(message)` sends through the default transport, and
`send(message, 'mailgun')` through a named one. The result has the `messageId` of the provider and
the `driver` that sent it:

```ts
import { MAIL } from '@launchwrighthq/mail';

const mail = app.get(MAIL);

const { messageId } = await mail.send({
  to: 'ada@example.com',
  subject: 'Episode 42 is out',
  text: 'The Daily Build has a new episode: https://podcasts.example/episodes/42',
});
```

A message has `from`, `to`, `cc`, `bcc`, `replyTo`, `subject`, `html`, `text`, `headers`,
`attachments`, `tags`, `idempotencyKey`, `unsubscribe` and `providerOptions`. An address is
`ada@example.com`, `Ada <ada@example.com>` or `{ email, name }`. A message needs a subject and at
least one of `html` and `text`. An address with a line break, a reserved header or an empty
subject fails with `mail.message.invalid`.

### Attachments, Tags and Headers {#attachments-tags-and-headers}

```ts
await mail.send({
  to: 'ada@example.com',
  subject: 'Your transcript',
  text: 'The transcript is attached.',
  attachments: [{ filename: 'episode-42.txt', content: transcript, contentType: 'text/plain' }],
  tags: { campaign: 'transcripts' },
  headers: { 'X-Show': 'daily-build' },
});
```

An attachment `contentType` is a media type such as `text/plain`, with optional parameters:
`text/plain; charset=utf-8`. A parameter value is a token or a quoted string. The value has 255
characters at most. A control character, a CR or an LF fails with `mail.message.invalid`.

A tag name and value hold letters, digits, `_` and `-`. The tags come back in the webhook events of
the provider. The headers cannot be address, subject, date, message id or MIME headers.

### Idempotency {#idempotency}

`idempotencyKey` is 1 to 256 printable ASCII characters. On a transport with the `idempotency`
capability, a repeat of the key inside the window of the provider sends nothing and returns the
first result. Use a key that names the thing you send:

```ts
await mail.send({ to, subject, text, idempotencyKey: `receipt-${orderId}` }, 'resend');
```

### Send Errors {#send-errors}

A provider refusal throws `mail.transport.rejected`. No answer throws
`mail.transport.unreachable`. Both carry `context.status`, `context.code` and `context.retryable`.
The flag is `true` for no answer, a 429 and a 5xx. The message holds only the status and the
provider error code, never body text.

`context.reason` is `recipient` when the provider refused the address of a recipient for good. Use it
to ask the user for another address. The `mailgun`, `resend` and `smtp` transports set it. Without
it, the refusal has another cause or the transport cannot tell:

```ts
import { LaunchwrightError } from '@launchwrighthq/kernel';

try {
  await mail.send({ to, subject, text });
} catch (err) {
  if (err instanceof LaunchwrightError && err.context.reason === 'recipient') return askForAnotherAddress();
  throw err;
}
```

## Templates {#templates}

A template is a folder under `templates.dir` (`mail/templates`). Messages hold the words, one file
per locale, and the MJML holds the layout of the body. The `new-episode` template of the example:

```text
mail/templates/new-episode/
  template.mjml
  messages/en.json
  messages/de.json
  preview.json
```

`template.mjml` has the elements that go inside `<mj-column>`:

```xml
<mj-text>{{ t.heading }}</mj-text>
<mj-button href="{{ v.url }}">{{ t.listen }}</mj-button>
```

`messages/en.json` has the subject and the texts. A message is ICU, and it reads the variables
of the call:

```json
{
  "subject": "New episode: {title}",
  "preheader": "{title} is out now",
  "heading": "{title} is out",
  "listen": "Listen now"
}
```

::: v-pre
`{{ t.<key> }}` puts a message. `{{ v.<path> }}` puts a variable, which must be a string or a
number. Both are HTML-escaped.
:::

A message key that no locale has throws `mail.template.message`, a
missing variable `mail.template.var`, and any other placeholder `mail.template.placeholder`. An
unknown template throws `mail.template.unknown`.

Pass `template`, `locale` and `vars` to `send`. The module renders the message and sends it, and
the `html` and `text` parts come from the template:

```ts
await mail.send({
  template: 'new-episode',
  locale: 'de',
  vars: { title: 'Episode 42', url: 'https://podcasts.example/episodes/42' },
  to: 'ada@example.com',
});
```

`mail.render(templateId, locale, vars)` returns `{ subject, html, text }` without sending. A
`text.txt` file in the folder gives the text part. Without it, the module makes the text from the
HTML.

### Layouts and Locales {#layouts-and-locales}

::: v-pre
A layout is an MJML file `<layout folder>/<name>.mjml` with the placeholders `{{ content }}`,
`{{ subject }}`, `{{ preheader }}`, `{{ locale }}` and `{{ dir }}` (`rtl` or `ltr`).
:::

A theme names
a layout folder in `templates.layouts.<theme>`, and `templates.theme` picks the theme. The theme
`default` is built in. A `template.json` with `{ "layout": "plain" }` picks another layout of the
theme. An unknown theme throws `mail.theme.unknown`.

A message key falls back along the locale chain: `pt-BR`, then `pt`, then `templates.fallbackLocale`
(`en`). So `messages/de.json` can hold only the keys that differ. A module adds its own template
folder with `mail.addTemplateDir(dir)`. The project folder comes first, so a project file with the
same id replaces the whole module template.

### Previewing a Template {#previewing-a-template}

```bash
lw mail preview new-episode --locale de
```

The command writes the HTML to `.lw/mail-preview/new-episode.de.html`. It takes the variables from
`preview.json` of the template. More options are `--theme`, `--layouts`, `--dir`, `--vars <file>`
and `--out <file>`. Set `templates.cache` to `false` while you edit templates, so the module reads
the files again on each render.

### Overrides in the Database {#overrides-in-the-database}

An operator can change a template without a deploy. `mail.templates.publish(id, parts, { tenantId })`
stores version N + 1 in `mail_templates`. The newest active row wins: a row of the tenant, then a
row with no tenant, then the project files, then the module files. A row replaces `body`,
`layout` and `text` when it has them, and its messages come first, key by key.
`mail.templates.setActive(id, version, false)` turns a version off. Set `templates.overrides` to
`false` to ignore the rows.

## Suppressions and Unsubscribe {#suppressions-and-unsubscribe}

The table `mail_suppressions` holds one row per address, in lower case, with a reason: `bounce`,
`complaint`, `unsubscribe` or `manual`. Before each send, `send()` reads it:

- A row of reason `bounce`, `complaint` or `manual` removes the address from `to`, `cc` and `bcc`.
- A row of reason `unsubscribe` removes the address only from a bulk message, one that has
  `unsubscribe`. A sign-in code still reaches an unsubscribed reader.
- With no `to` address left, `send()` throws `mail.recipient.suppressed` and sends nothing.

A bulk message names its unsubscribe link. The message gets the header `List-Unsubscribe` and, unless
`oneClick` is `false`, `List-Unsubscribe-Post` for one-click unsubscribe. The URL must be https, and
the transport needs the `headers` capability:

```ts
await mail.send({
  template: 'new-episode',
  locale: 'en',
  vars: { title: 'Episode 42', url },
  to: 'ada@example.com',
  unsubscribe: { url: 'https://podcasts.example/unsubscribe/abc123' },
});

await mail.suppressions.add('ada@example.com', 'unsubscribe', { source: 'link' });
```

`suppressions.fromEvents(events)` adds the recipient of each bounced and complained webhook event.
`mail.onSent(hook)` adds a hook that runs after each send that worked. A hook that throws is logged
as `mail.sent_hook.failed`, and the send stays sent. `mail.onFailed(hook)` adds a hook that runs
after each send that the transport refused or could not make. It gets the message, the error, its
`code` and its `status`, then `send` throws the error. A send inside a transaction passes it as
`send(message, driver, { tx })`: the suppression check and each hook get `tx`, so a hook writes its
row in the caller's transaction.

Each change of the list emits an event: `addressSuppressed` when a row is added or its reason
`unsubscribe` becomes a reason that blocks every message, and `addressUnsuppressed` when a row goes.
An `add` that changes no row emits nothing. A template override emits `templatePublished` for each
new version and `templateToggled` for each `setActive`. [Events](events.md#the-event-register)
lists the payloads.

## The Mail Outbox {#the-mail-outbox}

A mail that a request sends directly can go out for a state change that rolls back, or fail when
the provider is down. The mail outbox writes a row in your transaction and sends after the commit.
It builds the message at send time, so a one-time link in the mail is fresh. Define a kind once:

```ts
mail.outbox.define('podcasts.new_episode', async (row) => {
  const { title, url } = row.payload as { title: string; url: string };
  return { to: row.recipient, template: 'new-episode', locale: 'en', vars: { title, url } };
});
```

Then enqueue a row in the transaction of the change:

```ts
await db.transaction(async (tx) => {
  await episodes.publish(tx, episodeId);
  await mail.outbox.enqueue(
    'podcasts.new_episode',
    { title: 'Episode 42', url },
    { recipient: 'ada@example.com', tx, dedupeKey: `episode:${episodeId}:ada` },
  );
});
```

Set `mail.outbox.enabled` to `true` to schedule the job `mail.outbox`. It needs the `queue` module
(`mail.outbox.queue` is the boot error without it). The job runs every minute by default
(`outbox.cron`), claims up to `outbox.batch` (50) due rows, runs the `build` function and sends. A
failed send waits 1, 5, 15 and 60 minutes (`outbox.backoffMs`). After the end of the list, the last
wait repeats. The failure number `outbox.maxAttempts` (5) is final, and the row is `failed`. The
wait comes from `stepBackoffMs` of the `queue` module, so `MailOutbox.runDue` throws
`mail.outbox.queue` when it claims a row and `queue` is not installed. An error with `context.retryable` set to `false`, a suppressed recipient, an
invalid message or an unknown kind fails the row at once.

`queue` is an optional peer of `mail`. Mail loads it through `optionalPeer` with the literal
specifier of `peer-imports.mjs` and a local interface, so a project without `queue` type-checks the
mail sources, and a bundled app loads one copy of `queue`.

`enqueue` with a `dedupeKey` that a row already holds adds no row and returns `null`.
`resend(id)` puts a failed row back to `pending`. The automatic retries of one row send one
idempotency key, so a late delivery sends once. A resend sends a new key, because a provider
answers a repeated key in its window with the first result. `last_error` holds the error code and
the provider code, never a provider message. See [Scheduling](scheduling.md) for the job.

With `mail.outbox.enabled`, the daily job `mail.outbox.purge` (03:53 UTC) deletes the `sent` and
`failed` rows last changed more than `outbox.retentionDays` (30) days ago. A `pending` row stays.
The scheduler leader dispatches the job, so one replica runs it.

`recipient` and `payload` are personal columns. The erasure of a user reaches the outbox rows of
the user through the mail user data hook. See
[Soft Delete and Erasure](../database/soft-delete-erasure.md#user-data-hooks). The hook matches the
rows whose `user_id` names the user, and the rows sent to one of the user's emails in the user's
tenant or without a tenant. `enqueue(..., { userId })` fills the nullable column `user_id`. Set it
on a mail without a tenant: a row without a tenant whose `user_id` names another user stays,
because a user of another tenant can hold the same address.

The console page Mail outbox (`/mail`) is a tab of the Notifications entry of the sidebar. It lists
the rows of the tenant of the operator, newest first, in a data grid with a search box and state
chips. Each row shows the kind, the recipient, a state pill, the attempts, the last error, and the
created and sent times. An empty outbox shows an empty state with a mail icon and a Refresh
button. An operator with `mail.send` gets "Send again" in the row menu of a failed row, which
calls `resend`. The page needs `mail.read`. Pass `mailConsole` from `@launchwrighthq/mail/console` to
`consoleRoutes`, and add `MAIL_PAGES` from `@launchwrighthq/mail/console/react` to the pages of
`ConsoleApp`. See [Console Pages](../basics/console-pages.md#mounting-the-routes).

## Mailboxes {#mailboxes}

The module reads no inbox. A project that reads an inbox keeps that code in a domain module
of its own, such as `inbox`. [Project Structure](../getting-started/project-structure.md#domain-modules)
describes domain modules.

A config with `mail.mailbox` fails boot with `config.key.unknown`. Remove the key from the `mail`
section of `launchwright.config.ts`:

```text
config.key.unknown Unknown config key "mail.mailbox": the mail module reads no inbox. Remove mail.mailbox and read the inbox in the project.
```

## Webhook Events {#webhook-events}

A provider tells you about delivery, bounces and complaints with a webhook.
`mail.inbound.verify(driver, rawBody, headers)` checks the signature of one request and returns
normalized events: `{ type, messageId, at, driver, recipient?, url?, reason?, eventId? }`. `type` is
`delivered`, `bounced`, `complained`, `opened` or `clicked`. The `messageId` is the one that
`send()` returned. Give the raw body bytes. A body that you parsed and wrote again fails the
check of Resend and rapidmail.

```ts
const events = await mail.inbound.verify('resend', rawBody, request.headers);
await mail.suppressions.fromEvents(events);
```

The secrets are in config `mail.inbound.mailgun` (`signingKey`), `mail.inbound.resend` and
`mail.inbound.rapidmail` (`secret`, `whsec_...`). Each entry has `toleranceSeconds`, 300 by
default, and a timestamp further from now fails with `mail.inbound.expired`. A timestamp of 13
digits or more counts as milliseconds. The other errors are `mail.inbound.unconfigured`,
`mail.inbound.signature` and `mail.inbound.payload`. Drop repeats by `eventId`.

`mail.inbound.extend(driver, verifier)` adds a verifier of your own. Its type is
`MailInboundVerifier`. `InboundVerifier` is a deprecated alias of it for one release.

## Mail From Python {#mail-in-python}

The module has no Python package. A Python job that needs a mail writes an outbox event in its
own transaction. A TS module handles the event after the commit and writes one row of the mail
outbox. The `podcasts` AI app tells the API that a transcript is ready:

```python
await write_outbox(s, OutboxEvent("transcripts.ready", {"episodeId": episode_id, "userId": user_id}))
```

```ts
app.events.on(transcriptReady, async ({ episodeId, userId }, scope) => {
  const user = await findUser(scope.get(DB), userId);
  await scope.get(MAIL).outbox.enqueue('podcasts.transcript_ready', { episodeId }, {
    recipient: user.email,
    userId: user.id,
    dedupeKey: `transcript:${episodeId}`,
  });
});
```

The `dedupeKey` makes a second event with the same key add no row. TS decides whether to send,
renders the template and sends once. [Project Structure](../getting-started/project-structure.md#python-needs-a-mail)
shows the full example.

## Testing {#testing}

The `fake` transport keeps each message in `sent`. A test sends through the real manager and
reads the message that the transport took. The template of the example lives in a temporary
folder:

```ts
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createApp } from '@launchwrighthq/kernel';
import { MAIL, mailProvider, type FakeTransport } from '@launchwrighthq/mail';
import { tmpDir } from '@launchwrighthq/testing';
import { afterEach, describe, expect, it } from 'vitest';

let app: ReturnType<typeof createApp> | undefined;
afterEach(async () => {
  await app?.shutdown();
  app = undefined;
});

describe('new episode mail', () => {
  it('renders the German subject from the template', async () => {
    const dir = await tmpDir();
    await mkdir(join(dir, 'new-episode', 'messages'), { recursive: true });
    await writeFile(join(dir, 'new-episode', 'template.mjml'), '<mj-text>{{ t.heading }}</mj-text>');
    await writeFile(join(dir, 'new-episode', 'messages', 'en.json'), JSON.stringify({ subject: 'New episode: {title}', heading: '{title} is out' }));
    await writeFile(join(dir, 'new-episode', 'messages', 'de.json'), JSON.stringify({ subject: 'Neue Folge: {title}' }));

    app = createApp({
      providers: [mailProvider],
      config: { mail: { default: 'fake', from: 'Podcasts <noreply@podcasts.example>', templates: { dir } } },
    });
    await app.boot();
    const mail = app.get(MAIL);

    await mail.send({ template: 'new-episode', locale: 'de', vars: { title: 'Folge 42' }, to: 'ada@example.com' });

    const sent = (mail.driver() as FakeTransport).last().message;
    expect(sent.subject).toBe('Neue Folge: Folge 42');
    expect(sent.html).toContain('Folge 42 is out');
  });
});
```

The German file has no `heading`, so the body falls back to the English text. `failNext(error)` of
the fake transport makes the next send throw, and `clear()` empties `sent`. A test of the outbox
and the suppression list needs a `db` provider, as the module tests show.
`@launchwrighthq/mail/testing` exports `transportContract`, the suite that every transport passes,
and `FakeTransport`. The real providers replay recorded answers, so no test calls a live service.

`MailOutbox.resend`, `MailSuppressions.remove`, `TemplateVersions.publish` and
`TemplateVersions.setActive` take an optional `{ tx }`, as `MailSuppressions.add` does. See [Joining
a Transaction](../architecture/kernel-container.md#joining-a-transaction).

## Reference {#reference}

- [Module mail](../reference/modules/mail.md): every config key, export and the `lw mail preview` command.
- [Driver kind transport](../reference/drivers/mail-transport.md): the transport contract.
- [Queues](queues.md): the worker that runs the job `mail.outbox`.
- [Notifications](notifications.md): the `email` channel of `notify`.
