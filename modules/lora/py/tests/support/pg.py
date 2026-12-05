"""The catalog table of one test on the worker database of the test Postgres."""

from __future__ import annotations

from dataclasses import dataclass

from sqlalchemy.ext.asyncio import AsyncEngine


@dataclass(frozen=True)
class PgTable:
    engine: AsyncEngine
    name: str
