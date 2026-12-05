"""A TS request queues a job into the test Postgres; the Python worker log line has its trace."""

import io
import json
import subprocess
import uuid
from pathlib import Path

import psycopg
from launchwright.kernel import json_logger
from launchwright.queue import JobContext, PostgresQueueDriver, Worker, WorkerOptions, job
from pydantic import BaseModel

ROOT = Path(__file__).parents[5]
REQUEST = ROOT / "modules" / "queue" / "ts" / "tests" / "support" / "ts-traced-request.mts"
TRACE_ID = "4bf92f3577b34da6a3ce929d0e0e4736"
TRACEPARENT = f"00-{TRACE_ID}-00f067aa0ba902b7-01"


class Traced(BaseModel):
    n: int


async def test_logs_the_trace_id_of_the_ts_request_that_queued_the_job(db_url: str) -> None:
    suffix = uuid.uuid4().hex[:12]
    run = subprocess.run(
        ["node", "--import", "tsx", str(REQUEST), db_url, suffix, TRACEPARENT],
        cwd=ROOT,
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )
    assert run.returncode == 0, run.stderr
    written = json.loads(run.stdout.strip().splitlines()[-1])
    stream = io.StringIO()
    logger = json_logger(name=f"lwq_trace_{suffix}", stream=stream)
    try:

        @job("xlang.traced", payload=Traced)
        async def traced(p: Traced, ctx: JobContext) -> None:
            ctx.log.info("xlang.traced.ran")

        driver = PostgresQueueDriver(
            {"url": db_url, "table": written["table"], "pausesTable": f"lwq_t_pauses_{suffix}"}
        )
        worker = Worker(driver, [traced], WorkerOptions(owner="py-worker", logger=logger))
        assert await worker.run_once() == 1
        lines = [json.loads(line) for line in stream.getvalue().splitlines()]
        [ran] = [line for line in lines if line["msg"] == "xlang.traced.ran"]
        assert (ran["traceId"], ran["requestId"]) == (TRACE_ID, written["requestId"])
    finally:
        with psycopg.connect(db_url, autocommit=True) as conn:
            names = ("jobs", "effects", "pauses", "outbox_deliveries", "outbox", "inbound")
            for key in (*names, "schedules"):
                conn.execute(f'DROP TABLE IF EXISTS "lwq_t_{key}_{suffix}"'.encode())
