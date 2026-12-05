"""The ``live`` marker. A live test runs only with ``--live <provider>``."""

import pytest

MARKER = "live"


def live(provider: str) -> pytest.MarkDecorator:
    """Mark a test in ``tests/live/`` as a test against the real sandbox of ``provider``."""
    if not provider:
        raise ValueError("live() needs a provider name, for example live('stripe')")
    return pytest.mark.live(provider)
