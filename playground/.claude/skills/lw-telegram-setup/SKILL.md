---
name: lw-telegram-setup
description: Set up a Telegram bot in a Launchwright project. Use when you add the telegram module, add a bot, set its webhook, sync its menu, or check its BotFather settings.
---

# Set up a Telegram bot

1. Add the bot to config `telegram.bots.<name>` with its token from the env file. Give
   `telegram.webhook.secret` (32 characters or more) and `telegram.webhook.baseUrl`.
2. Mount the webhook route: `buildHonoApp(app, [telegramRoutes])`. The route is
   `POST /tg/bots/:botId`.
3. Add features in the app provider: `app.get(TELEGRAM_FEATURES).add(startFeature)`.
4. Run `lw tg webhook set`, then `lw tg menu sync`.
5. Run `lw tg checklist`. Do each `[todo]` and `[manual]` step in BotFather. The command exits 1
   while a step that `getMe` reads is to do.

Rules:

- Never put a bot token in code or in a log line. Keep it in the env file or the token vault.
- A command that a user may not run is not in the user's menu or /help. Give each command its
  `access` rule, and do not filter menus by hand.
- A callback payload over 64 bytes is stored by reference. Do not cut payloads to fit.
- Send through `ctx.reply` or `TELEGRAM_SENDER`, never with a raw `fetch`, so the rate gate holds.
