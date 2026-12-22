"""The word rule of a secret key. The kernel logger and ``secrets.redact`` use it.

``fixtures/secret-keys.cases.json`` of the kernel holds the cases that both sides pass.
"""

from __future__ import annotations

import re
from collections.abc import Callable, Iterable
from dataclasses import dataclass

from .errors import LaunchwrightError

SECRET_WORDS = ("password", "secret", "token", "key", "authorization")
"""A key with one of these words or its plural, in any case, is secret. TS: ``SECRET_WORDS``."""

SECRET_KEY_PATTERN = re.compile(f"^(?:{'|'.join(SECRET_WORDS)})s?$", re.IGNORECASE)
"""Matches one word of a key that is secret: a secret word, or the word with ``s``."""

SECRET_PARAMS = (
    "code",
    "key",
    "sig",
    "hash",
    "pin",
    "otp",
    "jwt",
    "pass",
    "assertion",
    "ticket",
    "oobCode",
    "accessCode",
    "otpCode",
    "codeVerifier",
    "verificationCode",
    "initData",
    "tgWebAppData",
    "SAMLResponse",
)
"""The URL parameters that hold a secret although no secret word is in the name. A name counts as
a whole, so ``code`` hides ``code`` and keeps ``country_code``. TS: ``SECRET_PARAMS``."""

_NOT_PLAIN = re.compile(r"[^A-Za-z0-9]")
_SEPARATORS = re.compile(r"[_\-.\s]+")
_WORD = re.compile(r"[A-Z]+(?=[A-Z][a-z])|[A-Z]?[a-z]+|[A-Z]+|\d+")


def _plain_name(name: str) -> str:
    return _NOT_PLAIN.sub("", name).lower()


_SECRET_PARAMS = frozenset(_plain_name(n) for n in SECRET_PARAMS)


def secret_param(name: str) -> bool:
    """True for a name of ``SECRET_PARAMS`` in any case, with or without separators:
    ``oob_code`` is ``oobCode``. TS twin: ``secretParam``."""
    return _plain_name(name) in _SECRET_PARAMS


def key_words(key: str) -> list[str]:
    """The words of a key: split on ``_``, ``-``, ``.``, white space and camelCase boundaries.

    ``x-api-key`` gives ``x``, ``api``, ``key``; ``refreshTOKEN`` gives ``refresh``, ``TOKEN``;
    ``APIKey`` gives ``API``, ``Key``. TS twin: ``keyWords``.
    """
    return [word for part in _SEPARATORS.split(key) for word in _WORD.findall(part)]


def key_matcher(terms: Iterable[str], *, allow: Iterable[str] = ()) -> Callable[[str], bool]:
    """A test that is true for a key when the words of one term are words of the key in a row.

    Each comparison ignores case, and the last word of a term also matches with ``s``. With
    ``SECRET_WORDS`` it gives the rule of ``SECRET_KEY_PATTERN``: ``monkey`` and ``tokenizer``
    are one word each, so they are not secret. A key of ``allow`` (whole key, any case) never
    matches. TS twin: ``keyMatcher``.
    """
    patterns = [w for w in ([x.lower() for x in key_words(t)] for t in terms) if w]
    allowed = {a.lower() for a in allow}

    def matches(key: str) -> bool:
        if key.lower() in allowed:
            return False
        words = [w.lower() for w in key_words(key)]
        return any(
            _in_a_row(words, pattern, start)
            for pattern in patterns
            for start in range(len(words) - len(pattern) + 1)
        )

    return matches


def _in_a_row(words: list[str], pattern: list[str], start: int) -> bool:
    last = len(pattern) - 1
    return all(
        words[start + i] == part or (i == last and words[start + i] == f"{part}s")
        for i, part in enumerate(pattern)
    )


@dataclass(frozen=True)
class RedactLists:
    """The project lists of config ``secrets.redact``. TS twin: ``RedactLists``.

    ``words`` are terms that every redaction adds to its own terms. ``allow`` holds whole keys
    that the word rule of every redaction leaves out.
    """

    words: tuple[str, ...] = ()
    allow: tuple[str, ...] = ()


# One value per process. It comes from config only, so every replica sets the same lists at boot.
_lists = RedactLists()


def set_redact_lists(words: Iterable[str] = (), allow: Iterable[str] = ()) -> None:
    """Set the project lists. The secrets provider calls it at register with ``secrets.redact``.

    Raises ``kernel.redact.word`` for a word without a letter or a digit.
    """
    global _lists
    terms = tuple(words)
    for word in terms:
        if not key_words(word):
            raise LaunchwrightError(
                "kernel.redact.word",
                f"the redact word {word!r} has no letter or digit;"
                " remove it from secrets.redact.words",
                context={"word": word},
            )
    _lists = RedactLists(terms, tuple(allow))


def redact_lists() -> RedactLists:
    """The project lists that ``set_redact_lists`` set last."""
    return _lists


def redact_matcher(terms: Iterable[str], *, allow: Iterable[str] = ()) -> Callable[[str], bool]:
    """``key_matcher`` of ``terms`` plus the project words, with ``allow`` plus the project allow
    keys. It reads the project lists at each call, so a matcher made before boot follows them.
    TS twin: ``redactMatcher``.
    """
    own_terms = tuple(terms)
    own_allow = tuple(allow)
    built: list[tuple[RedactLists, Callable[[str], bool]]] = []

    def matches(key: str) -> bool:
        lists = _lists
        if not built or built[0][0] is not lists:
            test = key_matcher((*own_terms, *lists.words), allow=(*own_allow, *lists.allow))
            built[:] = [(lists, test)]
        return built[0][1](key)

    return matches
