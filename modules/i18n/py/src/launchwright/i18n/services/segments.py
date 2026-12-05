"""The locale segment rule, the same as ``ts/src/services/segments.mts``.

The rule: lower case; the base language when exactly one supported locale has that base; the full
tag when more than one does (``zh-cn``, ``zh-tw``). The ``legacy`` map keeps old short segments
working after a sibling made them ambiguous (``zh`` to ``zh-TW``).
"""

from __future__ import annotations

import re
from collections.abc import Mapping, Sequence

from launchwright.i18n.services.registry import base_of
from launchwright.kernel import LaunchwrightError

_TAG = re.compile(r"^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$")


class SegmentRule:
    """A locale as it appears in a URL path, and back again."""

    def __init__(self, locales: Sequence[str], legacy: Mapping[str, str] | None = None) -> None:
        if not locales:
            raise LaunchwrightError(
                "i18n.locales.empty",
                "i18n.locales must name at least one locale",
                context={"key": "i18n.locales"},
            )
        by_lower: dict[str, str] = {}
        for tag in locales:
            if not _TAG.match(tag):
                raise LaunchwrightError(
                    "i18n.locales.invalid",
                    f'i18n.locales: "{tag}" is not a BCP 47 tag',
                    context={"key": "i18n.locales", "tag": tag},
                )
            if tag.lower() in by_lower:
                raise LaunchwrightError(
                    "i18n.locales.duplicate",
                    f'i18n.locales: "{tag}" is listed twice',
                    context={"key": "i18n.locales", "tag": tag},
                )
            by_lower[tag.lower()] = tag
        self.locales: tuple[str, ...] = tuple(locales)
        self._base_count: dict[str, int] = {}
        for tag in self.locales:
            self._base_count[base_of(tag)] = self._base_count.get(base_of(tag), 0) + 1

        table: dict[str, str] = {}
        for tag in self.locales:
            table[self.segment(tag)] = tag
            table[tag.lower()] = tag
        self._legacy: dict[str, str] = {}
        for raw, target in (legacy or {}).items():
            key = raw.lower()
            owner = by_lower.get(target.lower())
            if owner is None:
                raise LaunchwrightError(
                    "i18n.legacy.unknown",
                    f'i18n.legacy.{raw}: "{target}" is not in i18n.locales',
                    context={"key": f"i18n.legacy.{raw}"},
                )
            if key in table:
                raise LaunchwrightError(
                    "i18n.legacy.shadowed",
                    f'i18n.legacy.{raw}: "{raw}" is already the segment of {table[key]}',
                    context={"key": f"i18n.legacy.{raw}"},
                )
            self._legacy[key] = owner
        table.update(self._legacy)
        self._table = table

    def ambiguous_base(self, base: str) -> bool:
        """True when more than one supported locale has this base language."""
        return self._base_count.get(base.lower(), 0) > 1

    def segment(self, locale: str) -> str:
        """The URL segment of a locale: ``'ru-RU'`` to ``'ru'``, ``'zh-TW'`` to ``'zh-tw'``."""
        base = base_of(locale)
        return locale.lower() if self.ambiguous_base(base) else base

    def from_segment(self, segment: str) -> str | None:
        """The supported locale that a segment names, in any case, or None."""
        return self._table.get(segment.lower())

    def all(self) -> list[tuple[str, str]]:
        """Every supported locale with its canonical segment, in list order."""
        return [(locale, self.segment(locale)) for locale in self.locales]

    def table(self) -> dict[str, str]:
        """Every accepted lower-case input mapped to its locale."""
        return dict(self._table)
