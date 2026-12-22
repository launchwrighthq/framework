"""The affinity of a job that belongs to a group."""

from __future__ import annotations

import pytest
from launchwright.gpu.services.affinity import affinity_group, group_affinity


def test_reads_the_group_back_from_its_affinity() -> None:
    assert group_affinity("video") == "gpu.group:video"
    assert affinity_group(group_affinity("video")) == "video"


@pytest.mark.parametrize("affinity", [None, "", "host:h1", "gpu.group:"])
def test_finds_no_group_in_another_affinity(affinity: str | None) -> None:
    assert affinity_group(affinity) is None
