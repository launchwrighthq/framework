"""The locale registry. It reads ``locales.json``, the same file as the TS side."""

from __future__ import annotations

import json
from collections.abc import Iterable
from dataclasses import dataclass, replace
from functools import cache
from importlib.resources import files
from typing import Any, Literal

Direction = Literal["ltr", "rtl"]


@dataclass(frozen=True)
class LocaleInfo:
    """One locale. ``name`` is the English name, ``endonym`` the name in the locale itself."""

    tag: str
    name: str
    endonym: str
    dir: Direction


@dataclass(frozen=True)
class RegistryData:
    """The content of ``locales.json``."""

    locales: tuple[LocaleInfo, ...]
    language_aliases: dict[str, str]
    subtag_hints: dict[str, dict[str, str]]


def base_of(tag: str) -> str:
    """The lower-case language subtag of a tag: ``'pt-PT'`` gives ``'pt'``."""
    return tag.split("-")[0].lower()


def _row(raw: dict[str, Any]) -> LocaleInfo:
    direction: Direction = "rtl" if raw["dir"] == "rtl" else "ltr"
    return LocaleInfo(tag=raw["tag"], name=raw["name"], endonym=raw["endonym"], dir=direction)


@cache
def registry_data() -> RegistryData:
    """The parsed ``locales.json`` of this package."""
    raw = json.loads((files("launchwright.i18n.services") / "locales.json").read_text("utf-8"))
    return RegistryData(
        locales=tuple(_row(row) for row in raw["locales"]),
        language_aliases=dict(raw["languageAliases"]),
        subtag_hints={base: dict(hints) for base, hints in raw["subtagHints"].items()},
    )


class LocaleRegistry:
    """The registry rows plus a project's extra rows. An extra row replaces a row with its tag."""

    def __init__(self, extra: Iterable[LocaleInfo] = (), data: RegistryData | None = None) -> None:
        source = data or registry_data()
        self._rows: dict[str, LocaleInfo] = {}
        for row in (*source.locales, *extra):
            self._rows[row.tag.lower()] = row
        self.language_aliases = dict(source.language_aliases)
        self.subtag_hints = {base: dict(hints) for base, hints in source.subtag_hints.items()}

    def all(self) -> list[LocaleInfo]:
        """Every row, in file order, then the extra rows."""
        return list(self._rows.values())

    def describe(self, tag: str) -> LocaleInfo | None:
        """The row of ``tag``, else the row of its base language with ``tag`` kept."""
        exact = self._rows.get(tag.lower())
        if exact is not None:
            return exact
        base = self._rows.get(base_of(tag))
        return replace(base, tag=tag) if base is not None else None

    def dir(self, tag: str) -> Direction:
        """The text direction of ``tag``. A tag that the registry does not know is ``ltr``."""
        row = self.describe(tag)
        return row.dir if row is not None else "ltr"
