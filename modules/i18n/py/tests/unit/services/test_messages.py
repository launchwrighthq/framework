"""Messages in namespaces with the fallback to the source locale per key."""

from collections.abc import Mapping
from pathlib import Path
from typing import Any

import pytest
from launchwright.i18n import Messages, file_loader
from launchwright.kernel import LaunchwrightError

CATALOGS = Path(__file__).resolve().parents[4] / "fixtures" / "locales"


def test_loads_lazily_and_falls_back_per_key() -> None:
    calls: list[str] = []
    load = file_loader(CATALOGS)

    def loader(locale: str, namespace: str) -> Mapping[str, Any] | None:
        calls.append(f"{locale}/{namespace}")
        return load(locale, namespace)

    missing: list[tuple[str, str, str | None]] = []

    def on_missing(locale: str, key: str, fell_back_to: str | None) -> None:
        missing.append((locale, key, fell_back_to))

    messages = Messages("en-US", loader, on_missing)
    messages.load_namespace("ru-RU", "common")
    messages.load_namespace("ru-RU", "common")
    assert calls == ["en-US/common", "ru-RU/common"]
    assert messages.t("ru-RU", "common.files", {"count": 5}) == "5 файлов"
    assert messages.t("ru-RU", "common.nav.discover") == "Discover"
    assert messages.has("ru-RU", "common.nav.discover") is False
    assert messages.t("en-US", "common.nope") == "common.nope"
    assert missing == [("ru-RU", "common.nav.discover", "en-US"), ("en-US", "common.nope", None)]


def test_a_locale_without_the_namespace_uses_the_source() -> None:
    messages = Messages("en-US", file_loader(CATALOGS))
    messages.load_namespace("ru-RU", "account")
    assert messages.t("ru-RU", "account.title") == "Your account"


def test_fails_fast() -> None:
    messages = Messages("en-US", file_loader(CATALOGS))
    with pytest.raises(LaunchwrightError) as not_loaded:
        messages.t("ru-RU", "common.nav.home")
    assert not_loaded.value.code == "i18n.namespace.not_loaded"
    with pytest.raises(LaunchwrightError) as missing:
        messages.load_namespace("ru-RU", "none")
    assert missing.value.code == "i18n.namespace.missing"
    with pytest.raises(LaunchwrightError) as bad:
        messages.load_namespace("ru-RU", "../etc")
    assert bad.value.code == "i18n.namespace.invalid"
    with pytest.raises(LaunchwrightError) as key:
        messages.t("ru-RU", "nokey")
    assert key.value.code == "i18n.key.invalid"


def test_a_broken_translation_names_the_key() -> None:
    messages = Messages("en-US", file_loader(CATALOGS))
    messages.load_namespace("de-DE", "common")
    with pytest.raises(LaunchwrightError) as info:
        messages.t("de-DE", "common.greeting", {"name": "Ada"})
    assert info.value.code == "i18n.message.invalid"
    assert info.value.context["key"] == "common.greeting"


def test_add_replaces_a_namespace() -> None:
    messages = Messages("en")
    messages.add("en", "app", {"hi": "Hi {name}"})
    assert messages.t("en", "app.hi", {"name": "Ada"}) == "Hi Ada"
    messages.add("en", "app", {"hi": "Hello {name}"})
    assert messages.t("en", "app.hi", {"name": "Ada"}) == "Hello Ada"
