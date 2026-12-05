from pathlib import Path
from typing import Any

import pytest
from launchwright.i18n import I18nProvider, LocaleRegistry, LocaleResolver, Messages
from launchwright.kernel import BootError, make_container

ROOT = Path(__file__).resolve().parents[3]
CATALOGS = ROOT / "fixtures" / "locales"


def boot_error(i18n: dict[str, Any] | None) -> BootError:
    settings = {} if i18n is None else {"i18n": i18n}
    with pytest.raises(BootError) as info:
        make_container([I18nProvider()], settings, env_file=".env.local")
    return info.value


async def test_provider_binds_resolver_messages_and_registry() -> None:
    container = make_container(
        [I18nProvider()],
        {"i18n": {"locales": ["en-US", "ru-RU", "de-DE"], "messagesDir": str(CATALOGS)}},
    )
    resolver = await container.get(LocaleResolver)
    assert resolver.resolve("/", accept_language="ru") == "ru-RU"
    messages = await container.get(Messages)
    messages.load_namespace("de-DE", "account")
    assert messages.t("de-DE", "account.signOut") == "Abmelden"
    assert (await container.get(LocaleRegistry)).dir("he-IL") == "rtl"
    await container.close()


def test_boot_names_the_missing_locales_key() -> None:
    error = boot_error(None)
    assert error.key == "i18n.locales"
    assert error.env_file == ".env.local"
    assert "i18n.locales" in str(error)


def test_boot_names_bad_keys() -> None:
    assert boot_error({"locales": ["en-US"], "defaultLocale": "de-DE"}).key == "i18n.defaultLocale"
    assert boot_error({"locales": ["en-US"], "sourceLocale": "en-GB"}).key == "i18n.sourceLocale"
    assert boot_error({"locales": ["en-US", "xx-YY"]}).key == "i18n.locales"
    legacy = boot_error({"locales": ["zh-CN", "zh-TW"], "legacy": {"zh": "zh-HK"}})
    assert legacy.key == "i18n.legacy.zh"
    assert legacy.module == "i18n"
