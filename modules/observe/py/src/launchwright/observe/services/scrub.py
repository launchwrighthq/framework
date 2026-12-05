"""The value scrubber. TS twin: ``services/scrub.mts``.

``redact`` replaces the value of a secret key. This module removes a secret that sits inside a
string value: a URL password, a Telegram bot token, a bearer value.
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from typing import Any

SCRUBBED = "[redacted]"
"""The text that replaces a scrubbed part of a string."""

MAX_CHARS = 16_384
"""The longest string that the scrubber keeps. A longer string is cut, and its last partial
word becomes ``TRUNCATED``, so no half secret stays at the cut. Sentry also cuts long values."""

TRUNCATED = "[truncated]"

# ``Bearer <token>`` in a header value or a message.
_BEARER = re.compile(r"\b(Bearer)\s+[A-Za-z0-9._~+/=-]+", re.I)
# A Telegram bot token, ``<bot id>:<35 characters>``.
_BOT_TOKEN = re.compile(r"(?<!\d)\d{5,12}:[A-Za-z0-9_-]{35}(?![A-Za-z0-9_-])")
# The bound values that a Drizzle query error appends to its message (the TS rule).
_QUERY_PARAMS = re.compile(r"\nparams: [\s\S]*\Z")
# The bound values that a SQLAlchemy error puts on a line of its message.
_SQLALCHEMY_PARAMS = re.compile(r"\n\[parameters: [^\n]*")
# A word: the characters between spaces, quotes and angle brackets. URLs are found per word, so
# each pattern runs in time linear in the text.
_WORD = re.compile(r"[^\s\"'<>]+")
_SCHEME_CHARS = frozenset("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+.-")
_LETTERS = frozenset("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ")
# The characters that may not come before the ``/`` of a bare path: ASCII ``\w``, ``.``, ``/``
# and ``-``.
_PATH_BEFORE = (_SCHEME_CHARS - {"+"}) | {"_", "/"}
# The longest scheme that the scrubber reads before ``://``.
_MAX_SCHEME = 32

DROPPED_KEYS: frozenset[str] = frozenset({"detail", "where", "parameters", "params"})
"""Keys whose values an error event drops: a Postgres driver error quotes row values in
``detail`` and ``where``, and a query error carries its bound values in ``params`` or
``parameters``."""

MAX_DEPTH = 12
"""The deepest level that ``scrub_value`` walks. A deeper value is kept as it is."""


def _cap(text: str) -> str:
    if len(text) <= MAX_CHARS:
        return text
    head = text[:MAX_CHARS]
    end = max(head.rfind(c) for c in " \t\n\r\"'<>") + 1
    return head[:end] + TRUNCATED


def _scheme_at(word: str, colon: int) -> bool:
    """True when a scheme (a letter, then letters, digits, ``+``, ``.`` or ``-``) ends at
    ``colon``. Only the last ``_MAX_SCHEME`` characters before it count."""
    start = colon
    while start > 0 and colon - start < _MAX_SCHEME and word[start - 1] in _SCHEME_CHARS:
        start -= 1
    return any(c in _LETTERS for c in word[start:colon])


def _authority(word: str) -> int:
    """The index after the first ``://`` of ``word`` that follows a scheme, or -1."""
    at = word.find("://")
    while at != -1 and not _scheme_at(word, at):
        at = word.find("://", at + 1)
    return -1 if at == -1 else at + 3


def _url_password(match: re.Match[str]) -> str:
    """Replace the password of a URL. The user info ends at the last ``@`` of the word, so a
    password that holds ``@``, ``/``, ``?`` or ``#`` is replaced in full."""
    word = match.group(0)
    start = _authority(word)
    at = word.rfind("@")
    if start == -1 or at < start:
        return word
    colon = word.find(":", start, at)
    if colon == -1:
        return word
    return word[: colon + 1] + SCRUBBED + word[at:]


def scrub_string(text: str) -> str:
    """Remove each URL password, bearer value and bot token from ``text``, and the bound values
    of a query error. A text longer than ``MAX_CHARS`` is cut first."""
    text = _QUERY_PARAMS.sub("", _cap(text))
    text = _SQLALCHEMY_PARAMS.sub("", text)
    text = _WORD.sub(_url_password, text)
    text = _BEARER.sub(rf"\1 {SCRUBBED}", text)
    return _BOT_TOKEN.sub(SCRUBBED, text)


def cut_url(url: str) -> str:
    """A URL without its query and fragment."""
    return re.split(r"[?#]", url, maxsplit=1)[0]


def _url_start(word: str) -> int:
    """The index of the first URL part of ``word``: a bare ``/path`` or the authority after a
    scheme and ``://``. -1 when the word holds neither."""
    authority = _authority(word)
    for i, c in enumerate(word):
        if c == "/" and (i == 0 or word[i - 1] not in _PATH_BEFORE):
            return i if authority == -1 else min(i, authority)
    return authority


def _cut_word(match: re.Match[str]) -> str:
    """Cut the word at the first ``?`` or ``#`` after its URL start."""
    word = match.group(0)
    start = _url_start(word)
    if start == -1:
        return word
    found = [i for i in (word.find("?", start), word.find("#", start)) if i != -1]
    return word[: min(found)] if found else word


def cut_urls_in(text: str) -> str:
    """Remove the query and the fragment of each absolute URL and each ``/path`` in ``text``."""
    return _WORD.sub(_cut_word, text)


def _walk(value: Any, depth: int, drop_keys: bool, cut_urls: bool) -> Any:
    if isinstance(value, str):
        scrubbed = scrub_string(value)
        return cut_urls_in(scrubbed) if cut_urls else scrubbed
    if depth > MAX_DEPTH:
        return value
    if isinstance(value, Mapping):
        return {
            k: _walk(v, depth + 1, drop_keys, cut_urls)
            for k, v in value.items()
            if not (drop_keys and k in DROPPED_KEYS)
        }
    if isinstance(value, list | tuple):
        return [_walk(v, depth + 1, drop_keys, cut_urls) for v in value]
    return value


def scrub_value(value: Any, *, drop_keys: bool = False, cut_urls: bool = False) -> Any:
    """Return a copy of a plain value (the output of ``redact``) with every string scrubbed.

    With ``drop_keys``, the keys of ``DROPPED_KEYS`` are left out at every level. With
    ``cut_urls``, every URL in every string also loses its query and fragment.
    """
    return _walk(value, 0, drop_keys, cut_urls)
