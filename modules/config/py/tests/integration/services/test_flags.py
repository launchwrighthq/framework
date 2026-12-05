"""Feature flags read through ConfigReader from rows on the test Postgres."""

import json
from pathlib import Path

from launchwright.config import ConfigReader, FlagActor, parse_config_document
from sqlalchemy.ext.asyncio import AsyncEngine

from .test_reader import put

FIXTURE = json.loads(
    (Path(__file__).parents[4] / "fixtures" / "flags" / "rollout.json").read_text(encoding="utf-8")
)
KEY = FIXTURE["key"]


async def test_rows_override_the_default(engine: AsyncEngine, table: str) -> None:
    reader = ConfigReader(
        engine, parse_config_document(FIXTURE["document"]), machine_id="m1", table=table
    )
    await put(engine, table, "billing.beta", {"enabled": True}, "tenant", "t1")
    await put(engine, table, KEY, {"enabled": False})
    await put(engine, table, "feed.pilot", {"enabled": "yes"})
    await reader.refresh()
    flags = reader.flags
    assert flags.enabled("billing.beta", FlagActor(tenant_id="t1"))
    assert not flags.enabled("billing.beta", FlagActor(tenant_id="t2"))
    assert not any(flags.enabled(KEY, FlagActor(user_id=s["id"])) for s in FIXTURE["subjects"])
    assert not flags.enabled("feed.pilot", FlagActor(user_id="user-pro")), "an invalid row is off"
