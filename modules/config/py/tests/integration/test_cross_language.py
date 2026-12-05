"""TS sets values through ConfigService on the test Postgres. Python reads them."""

import json
import logging
import subprocess
import uuid
from pathlib import Path

import pytest
import sqlalchemy as sa
from launchwright.config import ConfigReader, config_key, load_config_document, with_code_keys
from launchwright.kernel import LaunchwrightError
from sqlalchemy.ext.asyncio import AsyncEngine

ROOT = Path(__file__).parents[5]
WRITER = ROOT / "modules" / "config" / "ts" / "tests" / "support" / "cross-writer.mts"


def no_fast(value: object) -> None:
    if value == "fast":
        raise ValueError("this process runs the safe feed only")


async def test_python_reads_what_ts_set(
    db_url: str, engine: AsyncEngine, tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    suffix = uuid.uuid4().hex[:12]
    run = subprocess.run(
        ["node", "--import", "tsx", str(WRITER), db_url, str(tmp_path), suffix],
        cwd=ROOT,
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )
    assert run.returncode == 0, run.stderr
    names = json.loads(run.stdout.strip().splitlines()[-1])
    try:
        entries = load_config_document(tmp_path / "config.json")
        reader = ConfigReader(engine, entries, machine_id="py-machine", table=names["overrides"])
        await reader.refresh()

        key = "abuse.signup_limit_per_hour"
        assert reader.get(key) == 30
        assert reader.get(key, tenant_id="tenant-a") == 40
        assert reader.get("feed.mode") == "fast", "the machine row of py-machine wins"
        assert reader.get("feed.banner") == "hello"
        assert reader.get("feed.limits") == {"min": 1, "max": 5}
        assert reader.get("worker.concurrency") == 8
        assert reader.get("abuse.blocked_countries") == [], "an invalid row reads as the default"
        with pytest.raises(LaunchwrightError) as caught:
            reader.get_or_throw("abuse.blocked_countries")
        assert caught.value.code == "config.stored.invalid"

        mode = entries["feed.mode"]
        safe_only = config_key(
            "feed.mode", mode.schema, mode.summary, default="safe", check=no_fast
        )
        strict = ConfigReader(
            engine,
            with_code_keys(entries, [safe_only]),
            machine_id="py-machine",
            table=names["overrides"],
        )
        with caplog.at_level(logging.WARNING, logger="launchwright.config"):
            await strict.refresh()
            await strict.refresh()
        assert strict.get("feed.mode") == "safe", "the TS row that the Python check refuses"
        logged = [r for r in caplog.records if r.getMessage() == "config.stored.invalid"]
        assert [getattr(r, "key", None) for r in logged].count("feed.mode") == 1

        other = ConfigReader(engine, entries, machine_id="other", table=names["overrides"])
        await other.refresh()
        assert other.get("feed.mode") == "safe"

        async with engine.connect() as conn:
            audit = (
                await conn.execute(sa.text(f'select count(*) from "{names["audit"]}"'))
            ).scalar_one()
        assert audit == 6
    finally:
        async with engine.begin() as conn:
            await conn.execute(
                sa.text(f'drop table if exists "{names["overrides"]}", "{names["audit"]}"')
            )
