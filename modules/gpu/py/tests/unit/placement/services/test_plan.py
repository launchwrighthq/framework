"""The ready deadline of one pool in the fleet plan."""

from __future__ import annotations

import pytest
from launchwright.kernel import LaunchwrightError

from ....support.fleet import plan


def test_leaves_the_ready_deadline_of_a_pool_to_the_setting_by_default() -> None:
    assert plan().pools["speech"].ready_deadline_seconds is None


@pytest.mark.parametrize("key", ["readyDeadlineSeconds", "ready_deadline_seconds"])
@pytest.mark.parametrize("seconds", [0, 7200])
def test_reads_the_ready_deadline_of_a_pool(key: str, seconds: int) -> None:
    assert plan(pool={key: seconds}).pools["speech"].ready_deadline_seconds == seconds


def test_refuses_a_negative_ready_deadline() -> None:
    with pytest.raises(LaunchwrightError) as info:
        plan(pool={"readyDeadlineSeconds": -1})
    assert info.value.code == "gpu.plan.invalid"
