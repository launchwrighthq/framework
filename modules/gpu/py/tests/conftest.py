"""Fixtures of the gpu tests."""

from __future__ import annotations

from collections.abc import Iterator

import pytest
import respx

from .support.routes import Recorded, route_loader


@pytest.fixture
def recorded() -> Iterator[Recorded]:
    """``recorded("vast.json")`` adds the routes of a file in ``fixtures/routes``."""
    with respx.mock(assert_all_called=False, assert_all_mocked=True) as router:
        yield route_loader(router)
