"""The dishka provider of launchwright-i18n."""

from dishka import Scope, provide
from launchwright.i18n.services.messages import Messages, file_loader
from launchwright.i18n.services.registry import LocaleInfo, LocaleRegistry
from launchwright.i18n.services.resolver import LocaleResolver
from launchwright.i18n.settings import I18nSettings
from launchwright.kernel import BootError, LaunchwrightError, Provider, Settings


def build_registry(settings: I18nSettings) -> LocaleRegistry:
    return LocaleRegistry(
        LocaleInfo(tag=row.tag, name=row.name, endonym=row.endonym, dir=row.dir)
        for row in settings.extra_locales
    )


def build_resolver(settings: I18nSettings, registry: LocaleRegistry) -> LocaleResolver:
    """Build the resolver. A bad setting raises ``LaunchwrightError`` with ``context['key']``."""
    for tag in settings.locales:
        if registry.describe(tag) is None:
            raise LaunchwrightError(
                "i18n.locales.unknown",
                f'i18n.locales: "{tag}" is not in the locale registry; '
                "add a row with i18n.extraLocales",
                context={"key": "i18n.locales", "tag": tag},
            )
    if settings.source_locale is not None and settings.source_locale not in settings.locales:
        raise LaunchwrightError(
            "i18n.source.unknown",
            f'i18n.sourceLocale: "{settings.source_locale}" is not in i18n.locales',
            context={"key": "i18n.sourceLocale"},
        )
    return LocaleResolver(
        settings.locales,
        default_locale=settings.default_locale,
        legacy=settings.legacy,
        cookie=settings.cookie,
        registry=registry,
    )


class I18nProvider(Provider):
    """Provides the ``LocaleRegistry``, the ``LocaleResolver`` and ``Messages`` at APP scope."""

    name = "i18n"
    section = "i18n"
    settings_model = I18nSettings
    scope = Scope.APP

    def boot(self, settings: Settings) -> None:
        section = settings.section("i18n", I18nSettings)
        try:
            build_resolver(section, build_registry(section))
        except LaunchwrightError as error:
            raise BootError(
                error.code, error.message, key=error.context.get("key"), context=error.context
            ) from error

    @provide
    def registry(self, settings: I18nSettings) -> LocaleRegistry:
        return build_registry(settings)

    @provide
    def resolver(self, settings: I18nSettings, registry: LocaleRegistry) -> LocaleResolver:
        return build_resolver(settings, registry)

    @provide
    def messages(self, settings: I18nSettings, resolver: LocaleResolver) -> Messages:
        source = settings.source_locale or resolver.default_locale
        return Messages(source, file_loader(settings.messages_dir))
