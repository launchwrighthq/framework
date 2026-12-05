"""The public API of launchwright-i18n: ICU messages, the locale registry, the segment rule and
the locale resolver. The behaviour matches ``@launchwrighthq/i18n``."""

from launchwright.i18n.provider import I18nProvider
from launchwright.i18n.services.hashes import (
    drifted_keys,
    flatten_catalog,
    flatten_namespaces,
    fnv1a,
    missing_keys,
    source_hashes,
)
from launchwright.i18n.services.icu import (
    IcuSyntaxError,
    format_message,
    format_number,
    syntax_error,
)
from launchwright.i18n.services.messages import Messages, NamespaceLoader, file_loader, split_key
from launchwright.i18n.services.registry import (
    Direction,
    LocaleInfo,
    LocaleRegistry,
    RegistryData,
    base_of,
    registry_data,
)
from launchwright.i18n.services.resolver import LocaleResolver, parse_accept_language
from launchwright.i18n.services.segments import SegmentRule
from launchwright.i18n.settings import ExtraLocale, I18nSettings

__all__ = [
    "Direction",
    "ExtraLocale",
    "I18nProvider",
    "I18nSettings",
    "IcuSyntaxError",
    "LocaleInfo",
    "LocaleRegistry",
    "LocaleResolver",
    "Messages",
    "NamespaceLoader",
    "RegistryData",
    "SegmentRule",
    "base_of",
    "drifted_keys",
    "file_loader",
    "flatten_catalog",
    "flatten_namespaces",
    "fnv1a",
    "format_message",
    "format_number",
    "missing_keys",
    "parse_accept_language",
    "registry_data",
    "source_hashes",
    "split_key",
    "syntax_error",
]
