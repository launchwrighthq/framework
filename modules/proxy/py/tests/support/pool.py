"""A pool on the test Postgres, and factories for its rows.

TS twin: ``ts/tests/support/pool.mts``.
"""

from __future__ import annotations

import json
import logging
from datetime import datetime
from pathlib import Path
from typing import Any

import sqlalchemy as sa
from launchwright.kernel import Clock, EventBus
from launchwright.proxy import Proxy, ProxyPool, ProxySettings, proxy_tables
from launchwright.proxy.services.breaker import BreakerStore
from launchwright.proxy.services.events import (
    ASSIGNMENT_CREATED,
    ASSIGNMENT_RELEASED,
    EXIT_BANNED,
    FAULT_REPORTED,
)
from launchwright.proxy.services.exit_rows import SecretBox, values_of
from launchwright.secrets import SealedBox
from pydantic import SecretStr
from sqlalchemy.ext.asyncio import AsyncEngine

FIXTURES = Path(__file__).resolve().parents[3] / "fixtures"
TABLES = proxy_tables()


def fixture(*parts: str) -> Any:
    return json.loads(FIXTURES.joinpath(*parts).read_text(encoding="utf-8"))


def sealed_box() -> SealedBox:
    return SealedBox(SealedBox.generate_key(), SealedBox.generate_key())


def make_pool(
    engine: AsyncEngine,
    config: dict[str, Any],
    *,
    box: SecretBox | None = None,
    clock: Clock | None = None,
    logger: logging.Logger | None = None,
    breaker_store: BreakerStore | None = None,
    events: EventBus | None = None,
) -> ProxyPool:
    return ProxyPool(
        ProxySettings.model_validate(config),
        engine=engine,
        box=box or sealed_box(),
        tables=TABLES,
        clock=clock,
        logger=logger,
        breaker_store=breaker_store,
        events=events,
    )


def event_log() -> tuple[EventBus, list[tuple[str, Any]]]:
    """A bus that keeps each proxy event as ``(name, payload)``."""
    seen: list[tuple[str, Any]] = []
    bus = EventBus()
    for event in (ASSIGNMENT_CREATED, ASSIGNMENT_RELEASED, EXIT_BANNED, FAULT_REPORTED):
        bus.on(event, lambda p, name=event.name: seen.append((name, p)))
    return bus, seen


async def create_tables(engine: AsyncEngine) -> None:
    """The pool tables, as ``lw db migrate`` makes them from the TS schema."""
    async with engine.begin() as conn:
        await conn.run_sync(TABLES.metadata.create_all)


async def insert_exit(
    engine: AsyncEngine,
    box: SecretBox,
    now: datetime,
    *,
    profile: str,
    id: str,
    driver: str = "fake",
    country: str | None = None,
    ip: str | None = None,
    host: str | None = None,
    port: int = 8000,
    password: str | None = None,
    expires_at: datetime | None = None,
    valid: bool = True,
) -> str:
    """Write one ``proxy.exits`` row, the password sealed. Return the row id."""
    proxy = Proxy(
        id=id,
        profile=profile,
        driver=driver,
        scheme="http",
        host=host or ip or "192.0.2.1",
        port=port,
        password=SecretStr(password) if password is not None else None,
        country=country,
        exit_ip=ip,
    )
    values = values_of(proxy, box, now=now, expires_at=expires_at)
    async with engine.begin() as conn:
        await conn.execute(sa.insert(TABLES.exits).values({**values, "valid": valid}))
    return str(values["id"])


async def insert_assignment(
    engine: AsyncEngine, now: datetime, *, exit: str, task: str, holder: str
) -> None:
    async with engine.begin() as conn:
        await conn.execute(
            sa.insert(TABLES.assignments).values(
                exit_id=exit, task=task, holder=holder, assigned_at=now
            )
        )


async def insert_ban(
    engine: AsyncEngine, now: datetime, *, exit: str, task: str, subject: str = ""
) -> None:
    async with engine.begin() as conn:
        await conn.execute(
            sa.insert(TABLES.bans).values(
                exit_id=exit, task=task, subject=subject, reason="test ban", banned_at=now
            )
        )


async def history(engine: AsyncEngine, holder: str, task: str | None = None) -> list[str | None]:
    """The release reasons of a holder's rows, oldest first. None for a live row."""
    a = TABLES.assignments
    stmt = sa.select(a.c.release_reason).where(a.c.holder == holder).order_by(a.c.id)
    if task is not None:
        stmt = stmt.where(a.c.task == task)
    async with engine.connect() as conn:
        return list((await conn.execute(stmt)).scalars())


class LogSink(logging.Handler):
    """Keeps each record of one logger, so a test reads the lines and their fields."""

    def __init__(self) -> None:
        super().__init__(logging.DEBUG)
        self.records: list[logging.LogRecord] = []

    def emit(self, record: logging.LogRecord) -> None:
        self.records.append(record)

    def texts(self) -> list[str]:
        """Each record as its message and every extra field, as text."""
        return [json.dumps(vars(r), default=str) for r in self.records]


def sink_logger(name: str) -> tuple[logging.Logger, LogSink]:
    log = logging.getLogger(name)
    log.setLevel(logging.DEBUG)
    log.propagate = False
    sink = LogSink()
    log.addHandler(sink)
    return log, sink
