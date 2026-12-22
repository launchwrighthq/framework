"""The name of a service in a settings key."""

from __future__ import annotations

import pytest
from launchwright.gpu.services.names import service_key


@pytest.mark.parametrize(
    ("service", "key"), [("text.chat", "text-chat"), ("a.b.c", "a-b-c"), ("plain", "plain")]
)
def test_writes_each_dot_of_a_service_as_a_dash(service: str, key: str) -> None:
    assert service_key(service) == key
