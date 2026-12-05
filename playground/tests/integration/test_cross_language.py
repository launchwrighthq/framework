"""The hand-off between the TS app and the Python app over the shared tables of the queue.

TS dispatches remote jobs through the kind contracts of ``contracts/jobs/kinds/``, the worker of
the app ``ai`` runs them, and the Python module ``chat`` answers with ``chat.transcribed`` in the
queue outbox. The TS relay then gives the event to the listeners of the TS modules ``notes`` and
``notifications``. Both languages also read the extension column ``nickname``.
"""

import json
import os
import subprocess
import uuid
from collections.abc import Iterator
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

import psycopg
import pytest
from launchwright.db import create_engine, session
from playground_ai.main import worker
from playground_ai.modules.chat import emit_transcribed, transcribe

URL = os.environ.get("LW_TEST_DATABASE_URL", "postgresql://lw:lw@127.0.0.1:55432/lw_test")
PLAYGROUND = Path(__file__).parents[2]
SUPPORT = PLAYGROUND / "tests" / "support"
TENANT = "00000000-0000-0000-0000-000000000000"


def _in_database(url: str, name: str) -> str:
    """The URL of database ``name`` on the server of ``url``. The migrations name schema
    ``public``, so each run gets its own database, never a schema."""
    parts = urlsplit(url)
    return urlunsplit(parts._replace(path=f"/{name}"))


@pytest.fixture
def database() -> Iterator[str]:
    name = f"lw_playground_{uuid.uuid4().hex[:12]}"
    with psycopg.connect(URL, autocommit=True) as conn:
        conn.execute(f'CREATE DATABASE "{name}"'.encode())
    yield _in_database(URL, name)
    # No FORCE: the test role may not end an autovacuum worker. Each session of a test is closed.
    with psycopg.connect(URL, autocommit=True) as conn:
        conn.execute(f'DROP DATABASE IF EXISTS "{name}"'.encode())


def _node(script: str, *args: str) -> dict[str, object]:
    """Run a TS script of tests/support and return the JSON of its last stdout line."""
    run = subprocess.run(
        ["node", "--import", "tsx", str(SUPPORT / script), *args],
        cwd=PLAYGROUND,
        capture_output=True,
        text=True,
        timeout=180,
        check=False,
    )
    assert run.returncode == 0, run.stderr[-4000:]
    written: dict[str, object] = json.loads(run.stdout.strip().splitlines()[-1])
    return written


def _rows(url: str, query: bytes) -> list[tuple[object, ...]]:
    with psycopg.connect(url) as conn:
        return conn.execute(query).fetchall()


async def test_runs_remote_jobs_and_gives_the_result_event_to_a_ts_module(database: str) -> None:
    written = _node("ts-dispatch.mts", database)

    w, engine = worker(database, root=PLAYGROUND)
    try:
        assert await w.run_once() == 2
    finally:
        await engine.dispose()
    _node("ts-relay.mts", database)

    jobs = _rows(database, b"SELECT kind, state FROM queue_jobs ORDER BY kind")
    titles = sorted(str(r[0]) for r in _rows(database, b"SELECT title FROM notes"))
    open_events = _rows(
        database, b"SELECT name, last_error FROM queue_outbox WHERE delivered_at IS NULL"
    )
    assert written["greetId"] != written["transcribeId"]
    assert jobs == [
        ("playground.greet", "succeeded"),
        ("playground.transcribe", "succeeded"),
    ]
    assert titles == sorted(["Transcript: voice message v1", "hello Nick"])
    assert open_events == []


async def test_turns_two_python_events_of_one_voice_message_into_one_mail_row(
    database: str,
) -> None:
    # The TS listener sets the dedupe key of the mail outbox from the voice id, so the second
    # event writes no row.
    user_id = str(_node("ts-dispatch.mts", database, "--user-only")["userId"])
    engine = create_engine(database)
    try:
        for _ in range(2):
            async with session(engine) as s:
                await emit_transcribed(s, transcribe("v2", user_id), tenant_id=TENANT)
    finally:
        await engine.dispose()
    _node("ts-relay.mts", database)

    mails = _rows(database, b"SELECT kind, recipient, dedupe_key, state FROM mail_outbox")
    assert mails == [
        ("chat.transcribed", "ada@playground.test", "chat.transcribed:v2", "pending")
    ]
