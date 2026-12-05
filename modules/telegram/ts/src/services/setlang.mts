// The `/setlang` feature: a drop-in like `versionFeature`. `/setlang`
// shows an inline language picker; a tap stores the chosen locale in the state store under
// `locale:<botId>:<userId>` (no TTL), answers the tap, and calls the optional `onChange` so a
// project can re-push its menu. `resolveLocale` reads the same key. The picker buttons are callback
// actions on the route `setlang:pick`, with the locale code as the single argument.
import type { TgContext } from '../engine/services/context.mts';
import { defineFeature, type FeatureDef } from '../engine/services/feature.mts';
import { button, rows } from '../engine/services/keyboard.mts';
import { localeKey } from './locale.mts';

/** The callback route of a picker button: `setlang:pick:<locale code>`. */
export const SETLANG_PICK = 'setlang:pick';

/** One language the picker offers: the stored locale code and the button label. */
export interface SetlangLanguage {
  /** The supported locale code, for example `en` or `pt-br`. The resolver returns it. */
  code: string;
  /** The button label, for example `English` or `Русский`. */
  label: string;
}

export interface SetlangFeatureOptions {
  /** The languages the picker offers, in button order. */
  languages: readonly SetlangLanguage[];
  /** Buttons per row. Default 2. */
  perRow?: number;
  /** Runs after the choice is stored, with the chosen locale. A project re-pushes its menu here. */
  onChange?: (ctx: TgContext, locale: string) => Promise<void> | void;
  /** The prompt i18n key. Default `telegram.setlang.prompt`. */
  promptKey?: string;
  /** The confirmation i18n key, shown as the tap answer with `{language}`. Default `telegram.setlang.chosen`. */
  chosenKey?: string;
  /** The menu description i18n key. Default `telegram.menu.setlang`. */
  menuKey?: string;
}

/**
 * The `/setlang` feature. A project registers it beside its own features and passes the languages.
 * The stored locale key is the one `resolveLocale` reads, so the picker and the resolver agree.
 */
export function setlangFeature(opts: SetlangFeatureOptions): FeatureDef {
  const perRow = opts.perRow ?? 2;
  const promptKey = opts.promptKey ?? 'telegram.setlang.prompt';
  const chosenKey = opts.chosenKey ?? 'telegram.setlang.chosen';
  const menuKey = opts.menuKey ?? 'telegram.menu.setlang';
  const byCode = new Map(opts.languages.map((l) => [l.code, l]));
  return defineFeature({
    name: 'telegram-setlang',
    commands: {
      async setlang(ctx) {
        const keyboard = rows(
          opts.languages.map((l) => button.action(l.label, SETLANG_PICK, l.code)),
          perRow,
        );
        await ctx.reply(ctx.t(promptKey), { keyboard });
      },
    },
    actions: {
      [SETLANG_PICK]: async (ctx) => {
        const code = ctx.callback?.args[0];
        const language = typeof code === 'string' ? byCode.get(code) : undefined;
        if (!language || ctx.userId === undefined) {
          await ctx.answer();
          return;
        }
        await ctx.offers.set(localeKey(ctx.bot.id, ctx.userId), language.code);
        await ctx.answer(ctx.t(chosenKey, { language: language.label }));
        await opts.onChange?.(ctx, language.code);
      },
    },
    menu: [{ command: 'setlang', description: menuKey, priority: 800 }],
  });
}
