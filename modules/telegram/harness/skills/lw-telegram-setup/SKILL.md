---
name: lw-telegram-setup
description: Set up a Telegram bot in a Launchwright project. Use when you add the telegram module, add a bot, make a bot in BotFather, set its webhook, sync its menu, or set and check its BotFather settings.
---

# Set up a Telegram bot

1. Add the bot to config `telegram.bots.<name>` with its `username`, and with its token from the env
   file. Give `telegram.webhook.secret` (32 characters or more) and `telegram.webhook.baseUrl`.
2. Mount the webhook route: `buildHonoApp(app, [telegramRoutes])`. The route is
   `POST /tg/bots/:botId`.
3. Add features in the app provider: `app.get(TELEGRAM_FEATURES).add(startFeature)`.
4. Set the bot up in BotFather. Use one of the two paths below.
5. Run `lw tg webhook set`, then `lw tg menu sync`.
6. Run `lw tg checklist`. It exits 1 while a step is to do. A `[manual]` step has no proof: check it
   in BotFather.

## BotFather with an owner account

An owner account is the Telegram account that owns the bots. `lw tg account list` names the ones of
the project. With none, ask the user: they sign in with `lw tg account add <label>` in their own
terminal, or they take the manual path.

1. Write the wanted settings in config `telegram.bots.<name>.setup`: `name`, `inline`, `groups`,
   `groupPrivacy`, `mainApp`, `privacyUrl`, `descriptionPicture`, `previews`, `splash` and `app`. A
   step without a value is skipped. File paths start at the project root.
2. Run the dry run: `lw --env <env> tg setup <bot>`. It opens no connection.
3. Show the user each `[open]` step with its value, the environment and the account. Ask for their
   word. Do not go on without it.
4. Run `lw --env <env> tg setup <bot> --apply`. An environment other than `local` and `test` asks for
   the username of the bot on a terminal, so the user runs that one.
5. After a stop, read the reply of BotFather in the `[failed]` line. Fix the cause, then run the
   printed `Continue with` command. Do not run it again at once after a flood wait.
6. Run `lw tg checklist <bot>`. Commit the receipt `infra/telegram/<env>/<bot>.json`: it proves the
   settings that Telegram does not read back, and it holds no secret.

## BotFather by hand

Use this path when the project has no owner account.

1. The user makes the bot with `/newbot` and puts the token in the env file.
2. Run `lw tg checklist`. The user does each `[todo]` and `[manual]` step in BotFather, at the menu
   path that the line names.

## Rules

- Never ask for a phone number, a sign-in code, a password or a session, and never sign an account in
  yourself. The owner types them in their own terminal.
- Never put a bot token or a session in code or in a log line. Keep a token in the env file or the
  token vault. The keys `TELEGRAM_ACCOUNT_*` stay in `.env.ci`, and no app gets them.
- A command that a user may not run is not in the user's menu or /help. Give each command its
  `access` rule, and do not filter menus by hand.
- A callback payload over 64 bytes is stored by reference. Do not cut payloads to fit.
- Send through `ctx.reply` or `TELEGRAM_SENDER`, never with a raw `fetch`, so the rate gate holds.
