"""Deep redaction of secret keys in logs, errors and API output. The word rule is the kernel's."""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from typing import Any

from launchwright.kernel import SECRET_WORDS
from launchwright.kernel.key_words import redact_matcher

REDACTED = "[redacted]"
"""The text that replaces a secret value. The TS side and the kernel logger use the same text."""


def redact(value: Any, keys: Iterable[str] = (), *, allow: Iterable[str] = ()) -> Any:
    """Return a copy of ``value`` in which each secret key holds ``[redacted]``.

    A key is secret when one of its words (``key_words``) is a secret word or a word of
    ``secrets.redact.words``, or when it equals one of ``keys``. ``monkey`` is one word, so it is
    not secret. A key in ``allow`` or ``secrets.redact.allow`` is exempt from the word rule, but
    not from ``keys``. Each comparison ignores case. It walks mappings, lists
    and tuples at any depth. A cycle becomes ``[circular]``. Other values stay as they are. The
    input does not change.
    """
    extra = {k.lower() for k in keys}
    has_secret_word = redact_matcher(SECRET_WORDS, allow=allow)
    active: set[int] = set()

    def is_secret(key: object) -> bool:
        if not isinstance(key, str):
            return False
        return key.lower() in extra or has_secret_word(key)

    def walk(item: Any) -> Any:
        if not isinstance(item, Mapping | list | tuple):
            return item
        if id(item) in active:
            return "[circular]"
        active.add(id(item))
        try:
            if isinstance(item, Mapping):
                return {k: REDACTED if is_secret(k) else walk(v) for k, v in item.items()}
            items = [walk(v) for v in item]
            return tuple(items) if isinstance(item, tuple) else items
        finally:
            active.discard(id(item))

    return walk(value)
