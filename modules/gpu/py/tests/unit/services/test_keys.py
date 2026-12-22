"""The ``gpu.*`` keys of module ``config``, against the rules of the resolver."""

from __future__ import annotations

from typing import Any

import pytest
from launchwright.gpu.placement.services.live_values import FIELD_TYPES
from launchwright.gpu.services.keys import FIELDS, GPU_KEYS
from launchwright.gpu.services.live import gpu_registry
from pydantic import ValidationError

GOOD: list[tuple[str, Any]] = [
    ("gpu.limit.daily", {"USD": 2000}),
    ("gpu.defaults.idle_seconds", 300),
    ("gpu.group.video.daily", "none"),
    ("gpu.group.video.geolocation", []),
    ("gpu.pool.video-long.max", 0),
    ("gpu.card.a100-80.max_price_minor", 160),
    ("gpu.supplier.runpod-serverless.mode", "hold"),
    ("gpu.service.text-chat.copies", 2),
]
BAD: list[tuple[str, Any]] = [
    ("mode", "off"),
    ("daily", {"usd": 1}),
    ("daily", {"USD": -1}),
    ("max_gpus", 1.5),
    ("cards", []),
    ("suppliers", "vast"),
    ("min_reliability", 1.1),
    ("warn_percent", 0),
    ("batch", 0),
    ("copies", 17),
    ("ready_seconds", 0),
    ("spot", "yes"),
]


@pytest.mark.parametrize(("key", "value"), GOOD)
def test_finds_the_key_and_takes_its_value(key: str, value: Any) -> None:
    assert gpu_registry().entry(key).check(value) is None


def test_each_key_takes_an_environment_row_and_has_no_value_by_default() -> None:
    assert {(entry.scopes, entry.default) for entry in GPU_KEYS} == {(("environment",), None)}


@pytest.mark.parametrize(("field", "value"), BAD)
def test_the_save_and_the_resolver_refuse_the_same_value(field: str, value: Any) -> None:
    entry = next(entry for entry in GPU_KEYS if entry.key.endswith(f".{field}"))
    assert entry.check(value) is not None
    with pytest.raises(ValidationError):
        FIELD_TYPES[field].validate_python(value)


def test_the_resolver_has_a_rule_for_each_field_of_the_keys() -> None:
    assert set(FIELD_TYPES) == set(FIELDS)
