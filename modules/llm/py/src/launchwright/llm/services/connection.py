"""The connection of the llm tables: an injected ``connect``, else one psycopg connection per
call."""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from typing import Any

import psycopg

type Connect = Callable[[], Awaitable[psycopg.AsyncConnection[Any]]]


async def open_connection(
    connect: Connect | None, url: str, *, autocommit: bool = False
) -> psycopg.AsyncConnection[Any]:
    """A connection from ``connect`` (for example a pool), else a new one on ``url``. The caller
    closes it, so use it in ``async with``."""
    if connect is not None:
        return await connect()
    return await psycopg.AsyncConnection.connect(url, autocommit=autocommit)
