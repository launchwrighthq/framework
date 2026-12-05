"""A page of effect rows for an operator view: the arguments, the result and the in-memory form."""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import datetime

from launchwright.kernel import LaunchwrightError

from .effects import EFFECT_STATES, Effect

MAX_PAGE_LIMIT = 500


@dataclass(frozen=True)
class EffectPage:
    """One page of effects, newest first, and the count of all effects that match."""

    rows: list[Effect]
    total: int


def _refuse(argument: str, value: object, rule: str) -> LaunchwrightError:
    return LaunchwrightError(
        "queue.effect.page",
        f"effect page argument {argument}={value!r} is invalid; {rule}",
        context={"argument": argument, "value": value},
    )


def _count(value: object, low: int, high: int | None) -> bool:
    if isinstance(value, bool) or not isinstance(value, int):
        return False
    return value >= low and (high is None or value <= high)


def check_page(
    *,
    state: str | None,
    name: str | None,
    limit: int,
    offset: int,
    max_limit: int = MAX_PAGE_LIMIT,
) -> None:
    """Raise ``queue.effect.page`` for an argument out of its range. ``max_limit`` is the
    settings ``queue.effects.pageMax``."""
    if state is not None and state not in EFFECT_STATES:
        raise _refuse("state", state, f"use one of {', '.join(EFFECT_STATES)}")
    if name is not None and (not isinstance(name, str) or not name):
        raise _refuse("name", name, "use a non-empty effect name")
    if not _count(limit, 1, max_limit):
        raise _refuse("limit", limit, f"use an integer from 1 to {max_limit}")
    if not _count(offset, 0, None):
        raise _refuse("offset", offset, "use an integer of 0 or more")


def page_effects(
    rows: Iterable[Effect],
    *,
    state: str | None = None,
    name: str | None = None,
    limit: int = 50,
    offset: int = 0,
    max_limit: int = MAX_PAGE_LIMIT,
) -> EffectPage:
    """The page of ``rows`` in the order of the Postgres store: ``created_at`` then ``id``, both
    descending. A row with no ``created_at`` comes last."""
    check_page(state=state, name=name, limit=limit, offset=offset, max_limit=max_limit)
    found = [
        row
        for row in rows
        if (state is None or row.state == state) and (name is None or row.name == name)
    ]
    found.sort(
        key=lambda row: (row.created_at is not None, row.created_at or datetime.min, row.id),
        reverse=True,
    )
    return EffectPage(found[offset : offset + limit], len(found))
