"""The live source while the database does not answer."""

from __future__ import annotations

import logging
from collections.abc import Sequence
from datetime import UTC, datetime
from typing import Any, cast

import pytest
import sqlalchemy as sa
from launchwright.config import ConfigReader
from launchwright.db import create_engine
from launchwright.gpu.services.live import ConfigLive, gpu_registry
from launchwright.kernel import LaunchwrightError

KEY = "gpu.group.chat.max_gpus"


class RowsReader(ConfigReader):
    """A reader whose rows come from a list. ``down`` makes each read fail as a database does."""

    def __init__(self) -> None:
        engine = create_engine("postgresql+psycopg://nobody@localhost/none")
        super().__init__(engine, gpu_registry(), machine_id="m1")
        self.stored: list[dict[str, Any]] = []
        self.down = False

    async def _fetch(self, query: sa.Select[Any]) -> Sequence[sa.RowMapping]:
        if self.down:
            raise LaunchwrightError("config.load", "the database does not answer")
        return cast("Sequence[sa.RowMapping]", self.stored)


def row(key: str, value: Any, environment: str = "one") -> dict[str, Any]:
    return {
        "key": key,
        "scope": "environment",
        "scope_id": environment,
        "value": value,
        "updated_by": "op",
        "updated_at": datetime(2026, 11, 11, tzinfo=UTC),
        "reason": "test",
    }


async def test_raises_before_the_first_read_that_answers() -> None:
    reader = RowsReader()
    reader.down = True
    with pytest.raises(LaunchwrightError) as info:
        await ConfigLive(reader, "one").values()
    assert info.value.code == "config.load"


async def test_keeps_the_last_values_and_logs_one_line_per_outage(
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.WARNING, logger="launchwright.gpu.live")
    reader = RowsReader()
    live = ConfigLive(reader, "one")
    reader.stored = [row(KEY, 2)]
    assert await live.values() == {KEY: 2}
    for down in (True, True, False, True):
        reader.down = down
        assert await live.values() == {KEY: 2}
    lines = [record.message for record in caplog.records if record.message == "gpu.live.stale"]
    assert len(lines) == 2


async def test_an_empty_read_answers_with_no_value() -> None:
    assert await ConfigLive(RowsReader(), "one").values() == {}
