"""Keep proxy passwords out of logs and errors."""

from __future__ import annotations

import re
from collections.abc import Iterable
from urllib.parse import quote

from launchwright.proxy.drivers.proxy.contract import MASK

_URL_WITH_AUTH = re.compile(r"\b([a-z][a-z0-9+.-]*://)([^\s:@/]*):([^\s@/]*)@", re.IGNORECASE)


def redact_url(text: str) -> str:
    """Replace the password of every ``scheme://user:password@host`` in a text with ``***``."""

    def mask(m: re.Match[str]) -> str:
        scheme, user, password = m.group(1), m.group(2), m.group(3)
        return f"{scheme}{user}:@" if password == "" else f"{scheme}{user}:{MASK}@"

    return _URL_WITH_AUTH.sub(mask, text)


def scrub(text: str, secrets: Iterable[str | None] = ()) -> str:
    """Remove each URL password and each given secret (raw and URL-encoded) from a text.

    Secrets shorter than 3 characters are not replaced.
    """
    out = redact_url(text)
    for secret in secrets:
        if secret is None or len(secret) < 3:
            continue
        for form in dict.fromkeys((secret, quote(secret, safe="!*'()"))):
            out = out.replace(form, MASK)
    return out
