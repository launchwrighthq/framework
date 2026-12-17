"""Fixtures of the gpu tests."""

from __future__ import annotations

from collections.abc import Iterator

import pytest
import respx

from .support.children import Children
from .support.routes import Recorded, route_loader


@pytest.fixture
def children() -> Iterator[Children]:
    """Real child interpreters; the teardown kills each process group that a test started."""
    started = Children()
    yield started
    started.close()


@pytest.fixture
def recorded() -> Iterator[Recorded]:
    """``recorded("vast.json")`` adds the routes of a file in ``fixtures/routes``."""
    with respx.mock(assert_all_called=False, assert_all_mocked=True) as router:
        yield route_loader(router)
