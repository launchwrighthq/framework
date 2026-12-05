"""Error codes of the gpu module and the text rules of a provider refusal.

No error carries a key, a token, a host env value or a whole response body. A provider refusal
keeps a short excerpt of the provider text, with token-like runs redacted.
"""

from __future__ import annotations

import re
from typing import Any

from launchwright.kernel import LaunchwrightError

KEY_INVALID = "gpu.provider.key_invalid"
UNREACHABLE = "gpu.provider.unreachable"
REFUSED = "gpu.provider.refused"
CAPACITY = "gpu.provider.capacity"
NO_CREDIT = "gpu.provider.no_credit"
NO_OFFER = "gpu.provider.no_offer"
BAD_REPLY = "gpu.provider.bad_reply"
UNSUPPORTED = "gpu.provider.unsupported"
CURRENCY = "gpu.provider.currency"

EXCERPT_CHARS = 160
#: Provider texts that mean "nothing of this kind is free now".
CAPACITY_TEXT = re.compile(
    r"no (longer any )?instances (currently )?available|"
    r"could not find any pods with required specifications|"
    r"not enough (free )?gpus|no_such_ask|(is )?(no longer|not) available|"
    r"insufficient capacity|out of capacity",
    re.IGNORECASE,
)
#: Provider texts that mean "the account cannot pay" (vast answers 400 `insufficient_credit`).
CREDIT_TEXT = re.compile(r"insufficient[_ ](credit|funds|balance)", re.IGNORECASE)
#: Provider texts that reject the API key whatever the status (vast answers 404 with them).
KEY_TEXT = re.compile(r"auth_error|invalid user key", re.IGNORECASE)
#: Runs of 20 or more token characters: a key or a digest never survives into an excerpt.
TOKENISH = re.compile(r"[A-Za-z0-9_+/=.-]{20,}")


def sanitize(text: str) -> str:
    """One line of provider text, token-like runs redacted, at most ``EXCERPT_CHARS`` long."""
    return TOKENISH.sub("<redacted>", " ".join(text.split()))[:EXCERPT_CHARS]


def capacity(text: str) -> bool:
    return CAPACITY_TEXT.search(text) is not None


def no_credit(text: str) -> bool:
    return CREDIT_TEXT.search(text) is not None


def gpu_error(
    code: str,
    message: str,
    *,
    provider: str,
    uncertain: bool = False,
    status: int | None = None,
    excerpt: str = "",
    **context: Any,
) -> LaunchwrightError:
    """A provider error. ``uncertain`` means that the request may have taken effect."""
    return LaunchwrightError(
        code,
        message,
        context={
            "provider": provider,
            "uncertain": uncertain,
            "status": status,
            "excerpt": excerpt,
            **context,
        },
    )
