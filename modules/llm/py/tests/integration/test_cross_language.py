"""TS creates the llm tables and a price in the test Postgres; Python makes calls that write ledger
rows; TS reads those rows back through Drizzle."""

import json
import os
import subprocess
import uuid
from dataclasses import replace
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any

import psycopg
import pytest
from launchwright.kernel import Settings
from launchwright.llm import (
    CallOptions,
    ChatRequest,
    LedgerRow,
    LlmError,
    PostgresLedger,
    PostgresPrices,
    PostgresPromptOverrides,
    UserMessage,
    build_manager,
)
from launchwright.queue import OutboxEvent, write_outbox
from launchwright.queue.testing import outbox_table_sql
from psycopg import sql

# lw test gives the integration tier its test Postgres; module.toml [testing] services names it.
URL = os.environ["LW_TEST_DATABASE_URL"]
ROOT = Path(__file__).parents[5]
SCRIPT = ROOT / "modules" / "llm" / "ts" / "tests" / "support" / "ts-ledger.mts"


def _ts(suffix: str, action: str) -> Any:
    run = subprocess.run(
        ["node", "--import", "tsx", str(SCRIPT), URL, suffix, action],
        cwd=ROOT,
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )
    assert run.returncode == 0, run.stderr
    return json.loads(run.stdout.strip().splitlines()[-1])


async def test_ts_reads_the_ledger_rows_that_python_wrote() -> None:
    suffix = uuid.uuid4().hex[:12]
    tables = _ts(suffix, "create")
    try:
        manager = build_manager(
            Settings(
                {
                    "db": {
                        "url": URL,
                        "tables": {"llm": {"calls": tables["calls"], "prices": tables["prices"]}},
                    },
                    "llm": {
                        "profiles": {
                            "primary": {"driver": "fake", "defaultModel": "fake-small"},
                            "backup": {"driver": "fake", "defaultModel": "fake-small"},
                        },
                        "tasks": {"summarize": "primary|backup"},
                    },
                }
            )
        )
        assert isinstance(manager.ledger, PostgresLedger)
        assert manager.prices is not None
        primary = manager.chat_driver("primary")
        assert primary is not None
        primary.push({"text": ""})  # type: ignore[attr-defined]
        result = await manager.chat(
            "summarize",
            ChatRequest(messages=[UserMessage("Hello from Python.")]),
            CallOptions(
                tenant="0190f0f0-0000-7000-8000-0000000000dd", actor="py:test", job_id="job-1"
            ),
        )
        assert result.route.profile == "backup"
        with pytest.raises(LlmError):
            await manager.chat(
                "summarize", ChatRequest(messages=[UserMessage("[case:status-400] Bad.")])
            )

        rows = _ts(suffix, "read")
        assert [(r["profile"], r["chainPosition"], r["status"], r["errorKind"]) for r in rows] == [
            ("primary", 0, "error", "blank"),
            ("backup", 1, "ok", None),
            ("primary", 0, "error", "invalid_request"),
        ]
        ok = rows[1]
        assert ok["task"] == "summarize"
        assert ok["driver"] == "fake"
        assert ok["tenantId"] == "0190f0f0-0000-7000-8000-0000000000dd"
        assert (ok["actor"], ok["jobId"]) == ("py:test", "job-1")
        assert ok["inputTokens"] > 0
        assert ok["outputTokens"] > 0
        assert ok["requestChars"] == len("Hello from Python.")
        assert Decimal(ok["costUsd"]) > 0
        assert rows[2]["httpStatus"] == 400

        prices = PostgresPrices(URL, tables["prices"])
        price = await prices.price_for("fake", "fake-small", datetime.now(UTC))
        assert price is not None
        assert price.input_usd_per_mtok == Decimal("1.000000")
    finally:
        _drop(suffix)


def _drop(suffix: str) -> None:
    with psycopg.connect(URL, autocommit=True) as conn:
        for key in ("calls", "prices", "prompts"):
            conn.execute(f'DROP TABLE IF EXISTS "lwl_x_{key}_{suffix}"'.encode())


async def test_the_llm_tables_take_the_sqlalchemy_form_of_the_url() -> None:
    suffix = uuid.uuid4().hex[:12]
    tables = _ts(suffix, "create")
    prompts = f"lwl_x_prompts_{suffix}"
    scheme, _, rest = URL.partition("://")
    assert scheme in ("postgresql", "postgres")
    url = f"postgresql+psycopg://{rest}"
    try:
        await PostgresLedger(url, tables["calls"]).record(
            LedgerRow(
                started_at=datetime.now(UTC),
                task="summarize",
                modality="chat",
                profile="primary",
                driver="fake",
                model="fake-small",
                chain_position=0,
                attempt=1,
                status="ok",
                latency_ms=5,
            )
        )
        assert [(r["task"], r["profile"]) for r in _ts(suffix, "read")] == [
            ("summarize", "primary")
        ]
        price = await PostgresPrices(url, tables["prices"]).price_for(
            "fake", "fake-small", datetime.now(UTC)
        )
        assert price is not None
        with psycopg.connect(URL, autocommit=True) as conn:
            conn.execute(
                sql.SQL("INSERT INTO {} (path, version, body) VALUES (%s, 1, %s)").format(
                    sql.Identifier(prompts)
                ),
                ("chat/reply.prompt", "Hello."),
            )
        assert await PostgresPromptOverrides(url, prompts).latest() == {
            "chat/reply.prompt": "Hello."
        }
    finally:
        _drop(suffix)


def _row(task: str) -> LedgerRow:
    return LedgerRow(
        started_at=datetime.now(UTC),
        task=task,
        modality="chat",
        profile="primary",
        driver="fake",
        model="fake-small",
        chain_position=0,
        attempt=1,
        status="ok",
        latency_ms=5,
    )


async def test_a_rollback_of_the_caller_removes_the_ledger_row_and_the_outbox_row() -> None:
    suffix = uuid.uuid4().hex[:12]
    tables = _ts(suffix, "create")
    outbox = f"lwl_x_outbox_{suffix}"
    with psycopg.connect(URL, autocommit=True) as conn:
        for statement in outbox_table_sql(outbox):
            conn.execute(statement.encode())
    ledger = PostgresLedger(URL, tables["calls"])
    try:
        async with await psycopg.AsyncConnection.connect(URL) as conn:
            await ledger.record(_row("rolled-back"), conn=conn)
            await write_outbox(conn, OutboxEvent("notes.note_created", {"id": 1}), table=outbox)
            await conn.rollback()
            await ledger.record(_row("committed"), conn=conn)
            await conn.commit()
        assert [r["task"] for r in _ts(suffix, "read")] == ["committed"]
        with psycopg.connect(URL) as conn:
            count = conn.execute(sql.SQL("SELECT count(*) FROM {}").format(sql.Identifier(outbox)))
            assert count.fetchone() == (0,)
    finally:
        _drop(suffix)
        with psycopg.connect(URL, autocommit=True) as conn:
            conn.execute(f'DROP TABLE IF EXISTS "{outbox}", "{outbox}_deliveries"'.encode())


async def test_ts_reads_the_stop_reason_that_python_wrote() -> None:
    suffix = uuid.uuid4().hex[:12]
    tables = _ts(suffix, "create")
    ledger = PostgresLedger(URL, tables["calls"])
    try:
        cut = replace(_row("cut-off"), stop_reason="max_tokens")
        failed = replace(_row("failed"), status="error", error_kind="server", http_status=500)
        await ledger.record(cut)
        await ledger.record(failed)
        rows = _ts(suffix, "read")
        assert sorted((r["task"], r["stopReason"]) for r in rows) == [
            ("cut-off", "max_tokens"),
            ("failed", None),
        ]
    finally:
        _drop(suffix)
