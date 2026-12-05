"""Training registers its file in the catalog table of the test Postgres."""

from dataclasses import replace
from pathlib import Path

from launchwright.lora import (
    LoraCatalog,
    LoraTraining,
    TrainerManager,
)
from launchwright.lora.testing import make_job, raises

from ...support.pg import PgTable
from ...support.training import storage

T1 = "0190f0f0-0000-7000-8000-000000000001"


async def test_train_registers_in_the_real_catalog(tmp_path: Path, pg_table: PgTable) -> None:
    catalog = LoraCatalog(pg_table.engine, pg_table.name)
    training = LoraTraining(TrainerManager({"default": "fake"}), storage(), catalog)
    job = make_job(tmp_path)
    first = await training.train(
        job, tenant_id=T1, owner_kind="user", owner_id="u1", created_by="u1"
    )
    second = await training.train(
        replace(job, steps=41), tenant_id=T1, owner_kind="user", owner_id="u1", created_by="u1"
    )
    assert (first.record.version, second.record.version) == (1, 2)
    assert [r.version for r in await catalog.list(T1, owner_kind="user", owner_id="u1")] == [2, 1]
    assert (
        raises("lora.base.unknown", lambda: training.trainers.bases.get("x")).code
        == "lora.base.unknown"
    )
