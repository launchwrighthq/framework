"""The Python read side of the audit log: keyset pages and the CSV export, with the TS SQL.

``build_query`` and ``build_export`` give statements and open no connection. The runners
``query_sync``, ``query``, ``export_csv_sync`` and ``export_csv`` run them on the session of the
caller. A page and a cursor of one side are valid on the other (``audit-log.mts``).
"""

from __future__ import annotations

import base64
import json
import re
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Literal, get_args

import sqlalchemy as sa
from launchwright.audit.services.diff import to_json
from launchwright.audit.services.record import AUDIT_LOG, AuditEntry, record, record_sync
from launchwright.db import page_window
from launchwright.kernel import Actor, Clock, LaunchwrightError
from sqlalchemy.dialects import postgresql
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncSession
from sqlalchemy.orm import Session

Order = Literal[
    "desc", "asc", "at", "-at", "actor", "-actor", "action", "-action", "entity", "-entity"
]
"""A field sorts ascending, a leading ``-`` descending. ``desc`` is ``-at``, ``asc`` is ``at``."""
ORDERS: tuple[str, ...] = get_args(Order)
SortKey = tuple[str, str] | None
"""The sort field and the sort value of a cursor, or None for an order by ``at``."""

CSV_HEADER = (
    "at",
    "actor_id",
    "impersonator_id",
    "via",
    "action",
    "entity",
    "entity_id",
    "reason",
    "ip",
    "before",
    "after",
    "meta",
)
"""The header of ``export_csv``, the same as ``CSV_HEADER`` of TS."""

SEARCH_COLUMNS = ("action", "entity", "entity_id", "actor_id", "reason")
"""The columns in which ``AuditQuery.q`` finds its text."""

_UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.IGNORECASE)
_LIKE_SPECIAL = re.compile(r"[\\%_]")
_FORMULA = re.compile(r"^[=+\-@\t\r]")
_QUOTE = re.compile(r"[\",\r\n]")


@dataclass(frozen=True)
class AuditQuery:
    """The filters of ``query`` and ``export_csv``. ``from_`` is included, ``to`` is excluded.

    ``q`` finds its text in the ``SEARCH_COLUMNS``, in any case. ``order`` ``desc`` (None is
    ``desc``) gives the newest row first; ``actor``, ``action`` and ``entity`` sort by that column,
    then by ``(at, id)`` in the same direction. A row with no entity sorts as ``''``. ``limit``
    (1 to ``audit.maxLimit``), ``offset`` and ``cursor`` apply to ``query`` only. ``offset`` skips
    rows for a page by number and does not go with ``cursor``.
    """

    tenant_id: str
    limit: int = 50
    actor: str | None = None
    entity: str | None = None
    entity_id: str | None = None
    action: str | None = None
    from_: datetime | None = None
    to: datetime | None = None
    q: str | None = None
    order: Order | None = None
    cursor: str | None = None
    offset: int = 0


@dataclass(frozen=True)
class AuditRow:
    """One stored audit row: ``AuditEntry`` of TS."""

    id: str
    tenant_id: str
    at: datetime
    actor_id: str
    impersonator_id: str | None
    via: str | None
    action: str
    entity: str | None
    entity_id: str | None
    before: Any
    after: Any
    meta: dict[str, Any] | None
    reason: str | None
    ip: str | None


@dataclass(frozen=True)
class AuditPage:
    """One page in the order of the query. ``next_cursor`` is None on the last page."""

    rows: list[AuditRow]
    next_cursor: str | None


def like_pattern(text: str) -> str:
    """The ``ILIKE`` pattern that finds ``text`` anywhere. TS twin: ``likePattern``."""
    return "%" + _LIKE_SPECIAL.sub(r"\\\g<0>", text) + "%"


def csv_cell(value: str | None) -> str:
    """One CSV cell with the formula guard of TS ``csvCell``. None is an empty cell."""
    if value is None:
        return ""
    safe = f"'{value}" if _FORMULA.match(value) else value
    if not _QUOTE.search(safe):
        return safe
    doubled = safe.replace('"', '""')
    return f'"{doubled}"'


def encode_cursor(at_text: str, row_id: str, sort: SortKey = None) -> str:
    """The cursor of a row: base64url of ``[at, id]``, or ``[at, id, field, value]`` for an
    order by a field, with no padding, as TS writes it."""
    parts = [at_text, row_id] if sort is None else [at_text, row_id, *sort]
    text = json.dumps(parts, separators=(",", ":"))
    return base64.urlsafe_b64encode(text.encode()).rstrip(b"=").decode()


def _cursor_error() -> LaunchwrightError:
    return LaunchwrightError(
        "audit.query.cursor",
        "The audit cursor is not valid. Pass the next_cursor of the previous page "
        "in the same order.",
    )


def decode_cursor(cursor: str) -> tuple[str, str, SortKey]:
    """The ``(at, id, sort)`` of a cursor. Raises ``audit.query.cursor`` for a bad one."""
    try:
        raw = base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4))
        parsed = json.loads(raw.decode())
    except ValueError as error:
        raise _cursor_error() from error
    valid = (
        isinstance(parsed, list)
        and len(parsed) in (2, 4)
        and all(isinstance(part, str) for part in parsed)
        and _UUID.match(parsed[1]) is not None
    )
    if not valid:
        raise _cursor_error()
    return parsed[0], parsed[1], (parsed[2], parsed[3]) if len(parsed) == 4 else None


def tenant_filter(table: sa.Table, tenant_id: str) -> sa.ColumnElement[bool]:
    """The condition of the rows of one tenant. Raises ``db.tenant.invalid`` for a non-UUID."""
    if not isinstance(tenant_id, str) or not _UUID.match(tenant_id):
        raise LaunchwrightError(
            "db.tenant.invalid",
            f'Tenant id "{tenant_id}" is not a UUID.',
            context={"tenant_id": tenant_id},
        )
    return table.c.tenant_id == tenant_id


_SORT_COLUMNS = {"actor": "actor_id", "action": "action", "entity": "entity"}


def _sort(f: AuditQuery) -> tuple[str, bool]:
    """The sort field and whether it is ascending. TS twin: ``sortOf``."""
    order = "desc" if f.order is None else f.order
    if order not in ORDERS:
        raise LaunchwrightError(
            "audit.query.order",
            f"The audit order must be one of {', '.join(ORDERS)}.",
            context={"order": order},
        )
    if order in ("desc", "asc"):
        return "at", order == "asc"
    return order.removeprefix("-"), not order.startswith("-")


def _conditions(table: sa.Table, f: AuditQuery) -> list[sa.ColumnElement[bool]]:
    c = table.c
    out = [tenant_filter(table, f.tenant_id)]
    equal = (
        (c.actor_id, f.actor),
        (c.entity, f.entity),
        (c.entity_id, f.entity_id),
        (c.action, f.action),
    )
    out.extend(column == value for column, value in equal if value is not None)
    if f.from_ is not None:
        out.append(c.at >= f.from_)
    if f.to is not None:
        out.append(c.at < f.to)
    if f.q:
        pattern = like_pattern(f.q)
        out.append(sa.or_(*(c[name].ilike(pattern) for name in SEARCH_COLUMNS)))
    return out


def _sort_column(table: sa.Table, field: str) -> sa.ColumnElement[Any]:
    """The sort column of a field. TS twin: ``SORT_COLUMNS``."""
    column = table.c[_SORT_COLUMNS[field]]
    return sa.func.coalesce(column, "") if field == "entity" else column


def _sort_columns(table: sa.Table, field: str) -> list[sa.ColumnElement[Any]]:
    head = [] if field == "at" else [_sort_column(table, field)]
    return [*head, table.c.at, table.c.id]


def _order_by(table: sa.Table, sort: tuple[str, bool]) -> list[sa.UnaryExpression[Any]]:
    field, ascending = sort
    by = sa.asc if ascending else sa.desc
    return [by(column) for column in _sort_columns(table, field)]


def check_limit(limit: object, max_limit: int, what: str = "page") -> int:
    """``limit`` as an int from 1 to ``max_limit``. Raises ``audit.query.limit`` otherwise."""
    if isinstance(limit, bool) or not isinstance(limit, int) or not 1 <= limit <= max_limit:
        raise LaunchwrightError(
            "audit.query.limit",
            f"The audit {what} limit must be an integer from 1 to {max_limit}.",
            context={"limit": limit, "maxLimit": max_limit},
        )
    return limit


def _offset(f: AuditQuery) -> int:
    if isinstance(f.offset, bool) or not isinstance(f.offset, int) or f.offset < 0:
        raise LaunchwrightError(
            "audit.query.offset",
            "The audit offset must be an integer of 0 or more.",
            context={"offset": f.offset},
        )
    if f.offset > 0 and f.cursor:
        raise LaunchwrightError(
            "audit.query.offset",
            "Pass an offset or a cursor, not both.",
            context={"offset": f.offset},
        )
    return f.offset


def _after(table: sa.Table, sort: tuple[str, bool], cursor: str) -> sa.ColumnElement[bool]:
    """The keyset condition of the rows after ``cursor``. TS twin: ``after``."""
    at_text, row_id, key = decode_cursor(cursor)
    field, ascending = sort
    if (key is None) != (field == "at") or (key is not None and key[0] != field):
        raise _cursor_error()
    tail = [
        sa.cast(sa.literal(at_text), postgresql.TIMESTAMP(timezone=True)),
        sa.cast(sa.literal(row_id), postgresql.UUID(as_uuid=False)),
    ]
    head = [] if key is None else [sa.literal(key[1])]
    row = sa.tuple_(*_sort_columns(table, field))
    bound = sa.tuple_(*head, *tail)
    return row > bound if ascending else row < bound


def build_query(
    f: AuditQuery, *, table: sa.Table = AUDIT_LOG, max_limit: int = 200
) -> sa.Select[Any]:
    """The select of one page: ``limit + 1`` rows after the cursor or the offset, with
    ``at_text``.

    Raises ``db.page.invalid``, ``audit.query.offset``, ``audit.query.order``,
    ``audit.query.cursor`` or ``db.tenant.invalid`` before any I/O.
    """
    page_window(1, f.limit, max_size=max_limit)
    offset = _offset(f)
    sort = _sort(f)
    conditions = _conditions(table, f)
    if f.cursor:
        conditions.append(_after(table, sort, f.cursor))
    select = (
        sa.select(table, sa.cast(table.c.at, sa.Text).label("at_text"))
        .where(*conditions)
        .order_by(*_order_by(table, sort))
        .limit(f.limit + 1)
    )
    return select.offset(offset) if offset > 0 else select


def _row(values: sa.RowMapping) -> AuditRow:
    return AuditRow(**{name: values[name] for name in AuditRow.__dataclass_fields__})


def _page(rows: Sequence[sa.RowMapping], f: AuditQuery) -> AuditPage:
    page = rows[: f.limit]
    last = page[-1] if page else None
    cursor = None
    if len(rows) > f.limit and last is not None:
        field = _sort(f)[0]
        key = None if field == "at" else (field, last[_SORT_COLUMNS[field]] or "")
        cursor = encode_cursor(last["at_text"], last["id"], key)
    return AuditPage(rows=[_row(r) for r in page], next_cursor=cursor)


def query_sync(
    session: Session | Connection,
    f: AuditQuery,
    *,
    table: sa.Table = AUDIT_LOG,
    max_limit: int = 200,
) -> AuditPage:
    """One page of the rows that match ``f``, on a sync ``Session`` or ``Connection``."""
    rows = session.execute(build_query(f, table=table, max_limit=max_limit)).mappings().all()
    return _page(rows, f)


async def query(
    session: AsyncSession | AsyncConnection,
    f: AuditQuery,
    *,
    table: sa.Table = AUDIT_LOG,
    max_limit: int = 200,
) -> AuditPage:
    """The async form of ``query_sync``."""
    result = await session.execute(build_query(f, table=table, max_limit=max_limit))
    return _page(result.mappings().all(), f)


def build_count(f: AuditQuery, *, table: sa.Table = AUDIT_LOG) -> sa.Select[Any]:
    """The count of the rows that match the filters of ``f``. The page and the order do not
    apply."""
    return sa.select(sa.func.count()).select_from(table).where(*_conditions(table, f))


def count_sync(session: Session | Connection, f: AuditQuery, *, table: sa.Table = AUDIT_LOG) -> int:
    """The count of ``build_count``, on a sync ``Session`` or ``Connection``."""
    return int(session.execute(build_count(f, table=table)).scalar_one())


async def count(
    session: AsyncSession | AsyncConnection, f: AuditQuery, *, table: sa.Table = AUDIT_LOG
) -> int:
    """The async form of ``count_sync``."""
    return int((await session.execute(build_count(f, table=table))).scalar_one())


def build_export(
    f: AuditQuery, *, table: sa.Table = AUDIT_LOG, export_max: int = 10_000
) -> tuple[sa.Select[Any], sa.Select[Any]]:
    """The count and the select of an export. ``limit``, ``offset`` and ``cursor`` of ``f`` do
    not apply."""
    conditions = _conditions(table, f)
    sort = _sort(f)
    rows = sa.select(table).where(*conditions).order_by(*_order_by(table, sort)).limit(export_max)
    return build_count(f, table=table), rows


def _json_cell(value: Any) -> str | None:
    if value is None:
        return None
    return json.dumps(value, separators=(",", ":"), ensure_ascii=False)


def csv_text(rows: Iterable[sa.RowMapping]) -> str:
    """The CSV of the rows with ``CSV_HEADER`` and ``\\r\\n`` line ends, as TS ``exportCsv``."""
    lines = [",".join(CSV_HEADER)]
    for r in rows:
        cells = [
            to_json(r["at"]),
            r["actor_id"],
            r["impersonator_id"],
            r["via"],
            r["action"],
            r["entity"],
            r["entity_id"],
            r["reason"],
            r["ip"],
            _json_cell(r["before"]),
            _json_cell(r["after"]),
            _json_cell(r["meta"]),
        ]
        lines.append(",".join(csv_cell(cell) for cell in cells))
    return "\r\n".join(lines) + "\r\n"


def _too_large(total: int, export_max: int) -> None:
    if total > export_max:
        raise LaunchwrightError(
            "audit.export.too-large",
            f"The export matches {total} rows; at most {export_max}. Narrow the filters.",
            context={"total": total, "max": export_max},
        )


def export_entry(f: AuditQuery, rows: int, ip: str | None) -> AuditEntry:
    """The ``audit.export`` row of an export: the filters and the row count in ``meta``."""
    filters = {
        "actor": f.actor,
        "entity": f.entity,
        "entityId": f.entity_id,
        "action": f.action,
        "from": None if f.from_ is None else to_json(f.from_),
        "to": None if f.to is None else to_json(f.to),
        "q": f.q or None,
        "order": f.order,
    }
    meta: dict[str, Any] = {k: v for k, v in filters.items() if v is not None}
    meta["rows"] = rows
    return AuditEntry(
        action="audit.export",
        entity="audit",
        entity_id="csv",
        tenant_id=f.tenant_id,
        meta=meta,
        ip=ip,
    )


def export_csv_sync(
    session: Session | Connection,
    f: AuditQuery,
    *,
    actor: Actor | None = None,
    ip: str | None = None,
    table: sa.Table = AUDIT_LOG,
    export_max: int = 10_000,
    redact_keys: Iterable[str] = (),
    allow: Iterable[str] = (),
    clock: Clock | None = None,
) -> str:
    """The rows that match ``f`` as CSV, on a sync ``Session`` or ``Connection``.

    More than ``export_max`` rows raise ``audit.export.too-large``. With ``actor``, an
    ``audit.export`` row records the filters and the count in the transaction of ``session``.
    """
    count, select = build_export(f, table=table, export_max=export_max)
    _too_large(int(session.execute(count).scalar_one()), export_max)
    rows = session.execute(select).mappings().all()
    if actor is not None:
        record_sync(
            session,
            export_entry(f, len(rows), ip),
            actor=actor,
            table=table,
            redact_keys=redact_keys,
            clock=clock,
            allow=allow,
        )
    return csv_text(rows)


async def export_csv(
    session: AsyncSession | AsyncConnection,
    f: AuditQuery,
    *,
    actor: Actor | None = None,
    ip: str | None = None,
    table: sa.Table = AUDIT_LOG,
    export_max: int = 10_000,
    redact_keys: Iterable[str] = (),
    allow: Iterable[str] = (),
    clock: Clock | None = None,
) -> str:
    """The async form of ``export_csv_sync``."""
    count, select = build_export(f, table=table, export_max=export_max)
    _too_large(int((await session.execute(count)).scalar_one()), export_max)
    rows = (await session.execute(select)).mappings().all()
    if actor is not None:
        await record(
            session,
            export_entry(f, len(rows), ip),
            actor=actor,
            table=table,
            redact_keys=redact_keys,
            clock=clock,
            allow=allow,
        )
    return csv_text(rows)
