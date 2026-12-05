"""TS dispatches a job into the test Postgres; the Python worker claims and completes it."""

import json
import subprocess
import uuid
from pathlib import Path

import psycopg
from launchwright.queue import JobContext, QueueManager, job
from pydantic import BaseModel

ROOT = Path(__file__).parents[5]
DISPATCHER = ROOT / "modules" / "queue" / "ts" / "tests" / "support" / "ts-dispatch.mts"
TENANT = "0190f0f0-0000-7000-8000-0000000000dd"


class Echo(BaseModel):
    text: str
    n: int


async def test_python_worker_runs_a_job_that_ts_dispatched(db_url: str) -> None:
    suffix = uuid.uuid4().hex[:12]
    run = subprocess.run(
        ["node", "--import", "tsx", str(DISPATCHER), db_url, suffix],
        cwd=ROOT,
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )
    assert run.returncode == 0, run.stderr
    written = json.loads(run.stdout.strip().splitlines()[-1])
    table = written["table"]
    try:
        seen: list[tuple[Echo, str | None, int]] = []

        @job("xlang.echo", payload=Echo, max_attempts=3)
        async def echo(p: Echo, ctx: JobContext) -> None:
            seen.append((p, ctx.tenant_id, ctx.attempts))

        driver = {"url": db_url, "table": table, "pausesTable": f"lwq_x_pauses_{suffix}"}
        manager = QueueManager({"default": "postgres", "drivers": {"postgres": driver}})
        worker = manager.worker([echo], owner="py-worker")
        assert await worker.run_once() == 1
        assert seen == [(Echo(text="hello from TS", n=3), TENANT, 1)]

        with psycopg.connect(db_url) as conn:
            row = conn.execute(
                f'SELECT state, attempts, max_attempts, priority, lease_owner FROM "{table}"'
                " WHERE id = %s".encode(),
                (written["id"],),
            ).fetchone()
        assert row == ("succeeded", 1, 3, 2, None)
    finally:
        with psycopg.connect(db_url, autocommit=True) as conn:
            names = ("jobs", "effects", "pauses", "outbox_deliveries", "outbox", "inbound")
            for key in (*names, "schedules"):
                conn.execute(f'DROP TABLE IF EXISTS "lwq_x_{key}_{suffix}"'.encode())
