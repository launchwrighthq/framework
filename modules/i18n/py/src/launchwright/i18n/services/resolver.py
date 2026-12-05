"""The locale of a request: the path segment, the stored choice, ``Accept-Language``, the default.

The same order and the same matching as ``ts/src/services/resolver.mts``.
"""

from __future__ import annotations

import math
import re
from collections.abc import Mapping, Sequence

from launchwright.i18n.services.registry import Direction, LocaleRegistry, base_of
from launchwright.i18n.services.segments import SegmentRule
from launchwright.kernel import LaunchwrightError

_MAX_HEADER = 4096
_MAX_RANGES = 32


def parse_accept_language(header: str) -> list[str]:
    """The ranges of an ``Accept-Language`` header, best first, without ``q=0`` and ``*``."""
    ranges: list[tuple[str, float, int]] = []
    for at, part in enumerate(header[:_MAX_HEADER].split(",")[:_MAX_RANGES]):
        raw_tag, *params = part.strip().split(";")
        tag = raw_tag.strip()
        if tag in ("", "*"):
            continue
        q = 1.0
        for param in params:
            name, _, value = param.strip().partition("=")
            if name.strip().lower() == "q":
                try:
                    q = float(value)
                except ValueError:
                    # A malformed weight drops the range, as Number() gives NaN on the TS side.
                    q = math.nan
        if math.isfinite(q) and q > 0:
            ranges.append((tag, q, at))
    ranges.sort(key=lambda r: (-r[1], r[2]))
    return [tag for tag, _, _ in ranges]


def _cookie_value(header: str, name: str) -> str | None:
    for pair in header.split(";"):
        key, sep, value = pair.partition("=")
        if sep and key.strip() == name and key.strip():
            return value.strip()
    return None


def _first_segment(path: str) -> str:
    clean = re.split(r"[?#]", path, maxsplit=1)[0]
    return next((s for s in clean.split("/") if s), "")


class LocaleResolver:
    """Resolves the locale of a request. ``resolve`` never fails: the default is the last step."""

    def __init__(
        self,
        locales: Sequence[str],
        *,
        default_locale: str | None = None,
        legacy: Mapping[str, str] | None = None,
        cookie: str = "lw_locale",
        registry: LocaleRegistry | None = None,
    ) -> None:
        self.rule = SegmentRule(locales, legacy)
        self.supported: list[str] = list(self.rule.locales)
        self.registry = registry or LocaleRegistry()
        self.default_locale = default_locale or self.supported[0]
        if self.default_locale not in self.supported:
            raise LaunchwrightError(
                "i18n.default.unknown",
                f'i18n.defaultLocale: "{self.default_locale}" is not in i18n.locales',
                context={"key": "i18n.defaultLocale"},
            )
        self.cookie_name = cookie
        self._by_lower = {tag.lower(): tag for tag in self.supported}

    def segment(self, locale: str) -> str:
        return self.rule.segment(locale)

    def from_segment(self, segment: str) -> str | None:
        return self.rule.from_segment(segment)

    def dir(self, locale: str) -> Direction:
        return self.registry.dir(locale)

    def match(self, tag: str | None) -> str | None:
        """A free-form tag widened to a supported locale: exact, then the base language."""
        if not tag:
            return None
        wanted = tag.strip().lower().replace("_", "-")
        exact = self._by_lower.get(wanted)
        if exact is not None:
            return exact
        first, *rest = wanted.split("-")
        base = self.registry.language_aliases.get(first, first)
        candidates = [s for s in self.supported if base_of(s) == base]
        if len(candidates) <= 1:
            return candidates[0] if candidates else None
        for candidate in candidates:
            if candidate.lower().split("-")[-1] in rest:
                return candidate
        hints = self.registry.subtag_hints.get(base, {})
        for subtag in [*rest, "*"]:
            hinted = hints.get(subtag)
            if hinted is not None and hinted in candidates:
                return hinted
        return next((c for c in candidates if c.lower() == base), candidates[0])

    def from_accept_language(self, header: str | None) -> str | None:
        if not header:
            return None
        for tag in parse_accept_language(header):
            found = self.match(tag)
            if found is not None:
                return found
        return None

    def from_cookie(self, cookie: str | None) -> str | None:
        """The stored choice in a ``Cookie`` header, or a bare value, as a supported locale."""
        if not cookie:
            return None
        return self.match(_cookie_value(cookie, self.cookie_name) if "=" in cookie else cookie)

    def resolve(
        self, path: str, *, cookie: str | None = None, accept_language: str | None = None
    ) -> str:
        segment = _first_segment(path)
        return (
            (self.rule.from_segment(segment) if segment else None)
            or self.from_cookie(cookie)
            or self.from_accept_language(accept_language)
            or self.default_locale
        )
