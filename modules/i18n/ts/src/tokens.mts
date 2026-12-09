import { token } from '@launchwrighthq/kernel/tokens';
import type { Messages } from './services/messages.mts';
import type { LocaleRegistry } from './services/registry.mts';
import type { I18nResolver } from './services/resolver.mts';

/** The request locale resolver. It matches the `LocaleResolver` interface of `http`. */
export const LOCALE_RESOLVER = token<I18nResolver>('i18n.resolver');
/** The ICU message store. */
export const MESSAGES = token<Messages>('i18n.messages');
/** The locale registry with the project's extra rows. */
export const LOCALE_REGISTRY = token<LocaleRegistry>('i18n.registry');
