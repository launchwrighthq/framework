"""ICU messages in namespaces with a fallback to the source locale per key.

The same keys and the same fallback as ``ts/src/services/messages.mts``: a key is
``<namespace>.<path>``, and a catalog file is ``<dir>/<locale>/<namespace>.json``.
"""

from __future__ import annotations

import json
import re
from collections.abc import Callable, Mapping
from pathlib import Path

from launchwright.i18n.services.hashes import Catalog, flatten_catalog
from launchwright.i18n.services.icu import Value, format_message
from launchwright.kernel import LaunchwrightError

NamespaceLoader = Callable[[str, str], Catalog | None]
"""Loads one namespace of one locale. None means the locale has no file for it."""

_NAMESPACE = re.compile(r"^[A-Za-z0-9_-]+$")


def split_key(key: str) -> tuple[str, str]:
    """Split ``ns.path`` into the namespace and the path."""
    namespace, sep, path = key.partition(".")
    if not namespace or not sep or not path:
        raise LaunchwrightError(
            "i18n.key.invalid",
            f'message key "{key}" must be <namespace>.<path>',
            context={"key": key},
        )
    return namespace, path


def _check_namespace(namespace: str) -> None:
    if not _NAMESPACE.match(namespace):
        raise LaunchwrightError(
            "i18n.namespace.invalid",
            f'namespace "{namespace}" must match {_NAMESPACE.pattern}',
            context={"namespace": namespace},
        )


def file_loader(directory: str | Path) -> NamespaceLoader:
    """A loader that reads ``<directory>/<locale>/<namespace>.json``. A missing file is None."""
    root = Path(directory)

    def load(locale: str, namespace: str) -> Catalog | None:
        path = root / locale / f"{namespace}.json"
        try:
            text = path.read_text("utf-8")
        except FileNotFoundError:
            return None
        except OSError as error:
            raise LaunchwrightError(
                "i18n.catalog.read", f"cannot read {path}", context={"path": str(path)}
            ) from error
        try:
            data = json.loads(text)
        except json.JSONDecodeError as error:
            raise LaunchwrightError(
                "i18n.catalog.json", f"{path} is not valid JSON", context={"path": str(path)}
            ) from error
        if not isinstance(data, dict):
            raise LaunchwrightError(
                "i18n.catalog.shape", f"{path} must hold a JSON object", context={"path": str(path)}
            )
        return data

    return load


class Messages:
    """The message store. ``t`` falls back to the source locale per key, then returns the key."""

    def __init__(
        self,
        source_locale: str,
        loader: NamespaceLoader | None = None,
        on_missing: Callable[[str, str, str | None], None] | None = None,
    ) -> None:
        self.source_locale = source_locale
        self._loader = loader
        self._on_missing = on_missing
        self._catalogs: dict[tuple[str, str], dict[str, str]] = {}

    def add(self, locale: str, namespace: str, catalog: Catalog) -> None:
        """Add a namespace that is already in memory. It replaces the loaded one."""
        _check_namespace(namespace)
        self._catalogs[(locale, namespace)] = flatten_catalog(catalog)

    def is_loaded(self, locale: str, namespace: str) -> bool:
        return (locale, namespace) in self._catalogs

    def _load_one(self, locale: str, namespace: str) -> None:
        if (locale, namespace) in self._catalogs:
            return
        if self._loader is None:
            raise LaunchwrightError(
                "i18n.loader.missing",
                f"namespace {namespace} ({locale}) is not loaded and no loader is set",
                context={"locale": locale, "namespace": namespace},
            )
        catalog = self._loader(locale, namespace)
        if catalog is None and locale == self.source_locale:
            raise LaunchwrightError(
                "i18n.namespace.missing",
                f"the source locale {locale} has no namespace {namespace}",
                context={"locale": locale, "namespace": namespace},
            )
        self.add(locale, namespace, catalog or {})

    def load_namespace(self, locale: str, namespace: str) -> None:
        """Load a namespace for ``locale`` and the source locale."""
        _check_namespace(namespace)
        self._load_one(self.source_locale, namespace)
        if locale != self.source_locale:
            self._load_one(locale, namespace)

    def has(self, locale: str, key: str) -> bool:
        """True when ``locale`` has its own text for ``key``."""
        namespace, path = split_key(key)
        return path in self._catalogs.get((locale, namespace), {})

    def t(self, locale: str, key: str, values: Mapping[str, Value] | None = None) -> str:
        namespace, path = split_key(key)
        own_catalog = self._catalogs.get((locale, namespace))
        source_catalog = self._catalogs.get((self.source_locale, namespace))
        if own_catalog is None and source_catalog is None:
            raise LaunchwrightError(
                "i18n.namespace.not_loaded",
                f"namespace {namespace} is not loaded for {locale}; call load_namespace() first",
                context={"locale": locale, "namespace": namespace, "key": key},
            )
        own = (own_catalog or {}).get(path)
        if own is not None:
            return self._format(locale, own, values, key)
        source = None if locale == self.source_locale else (source_catalog or {}).get(path)
        if self._on_missing is not None:
            self._on_missing(locale, key, None if source is None else self.source_locale)
        if source is not None:
            return self._format(self.source_locale, source, values, key)
        return key

    def _format(
        self, locale: str, message: str, values: Mapping[str, Value] | None, key: str
    ) -> str:
        try:
            return format_message(locale, message, values)
        except LaunchwrightError as error:
            raise LaunchwrightError(
                error.code,
                f"message {key} ({locale}): {error.message}",
                context={**error.context, "key": key, "locale": locale},
            ) from error
