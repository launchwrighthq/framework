"""TS registers LoRAs through LoraService; Python lists them; Python registers; TS lists them."""

import json
import subprocess
import uuid
from pathlib import Path
from typing import Any

import sqlalchemy as sa
from launchwright.db import create_engine
from launchwright.lora import SYSTEM_TENANT_ID, LoraCatalog, LoraRegistration

ROOT = Path(__file__).parents[5]
SCRIPT = ROOT / "modules" / "lora" / "ts" / "tests" / "support" / "cross.mts"
TENANT_A = "0190f0f0-0000-7000-8000-00000000000a"
TENANT_B = "0190f0f0-0000-7000-8000-00000000000b"


def _node(*args: str) -> Any:
    run = subprocess.run(
        ["node", "--import", "tsx", str(SCRIPT), *args],
        cwd=ROOT,
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )
    assert run.returncode == 0, run.stderr
    return json.loads(run.stdout.strip().splitlines()[-1])


async def test_python_lists_what_ts_registered_and_ts_lists_what_python_registered(
    db_url: str,
) -> None:
    URL = db_url
    name = f"lwlora_{uuid.uuid4().hex[:10]}"
    engine = create_engine(URL)
    try:
        ids = _node("setup", URL, name)
        catalog = LoraCatalog(engine, name)

        rows = await catalog.list(TENANT_A)
        assert {r.name for r in rows} == {"house-style", "brand-a"}
        house = next(r for r in rows if r.name == "house-style")
        assert house.id == ids["system"]
        assert (house.tenant_id, house.owner_kind, house.owner_id) == (
            SYSTEM_TENANT_ID,
            "system",
            "system",
        )
        assert (house.review_status, house.reviewed_by, house.review_reason) == (
            "approved",
            "system",
            "seed",
        )
        assert house.trigger_words == ("hstyle", "house style")
        assert (house.sha256, house.size_bytes, house.trainer) == ("d" * 64, 4096, "ai-toolkit")
        assert house.meta == {"steps": 2000}
        assert {r.name for r in await catalog.list(TENANT_B)} == {"house-style", "brand-b"}
        assert await catalog.get(TENANT_A, ids["b"]) is None
        assert [r.name for r in await catalog.usable(TENANT_B, "flux-dev")] == ["house-style"]

        again = await catalog.register(
            LoraRegistration(
                tenant_id=TENANT_A,
                owner_kind="tenant",
                name="brand-a",
                base_model="sdxl",
                sha256="e" * 64,
                size_bytes=8192,
                storage_key=f"{TENANT_A}/lora/{'e' * 64}.safetensors",
                created_by="worker",
                trigger_words=["branda"],
                trainer="musubi-tuner",
            )
        )
        assert again.version == 2
        mine = await catalog.register(
            LoraRegistration(
                tenant_id=TENANT_A,
                owner_kind="user",
                owner_id="u1",
                name="face",
                base_model="flux-dev",
                sha256="f" * 64,
                size_bytes=100,
                storage_key=f"{TENANT_A}/lora/{'f' * 64}.safetensors",
                created_by="u1",
            )
        )

        listed = {row["id"]: row for row in _node("list", URL, name, TENANT_A)["rows"]}
        assert set(listed) == {ids["system"], ids["a"], again.id, mine.id}
        ts_again = listed[again.id]
        assert ts_again["version"] == 2
        assert ts_again["reviewStatus"] == "pending"
        assert ts_again["triggerWords"] == ["branda"]
        assert ts_again["sizeBytes"] == 8192
        assert listed[mine.id]["ownerKind"] == "user"
        assert listed[mine.id]["ownerId"] == "u1"
        assert listed[mine.id]["meta"] is None
        assert {row["name"] for row in _node("list", URL, name, TENANT_B)["rows"]} == {
            "house-style",
            "brand-b",
        }
    finally:
        async with engine.begin() as conn:
            await conn.execute(sa.text(f'DROP TABLE IF EXISTS "{name}"'))
        await engine.dispose()
