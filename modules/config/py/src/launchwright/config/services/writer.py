"""The writes of a config override on the caller's transaction.

``build_set`` and ``build_unset`` give the statements: the audit row, the override row and a
``pg_notify``. Postgres sends the notify at commit, so a rollback sends nothing. The runners
``set_sync``, ``unset_sync``, ``set`` and ``unset`` never commit and never roll back. After the
commit of the caller, they put the change into the cache of the reader.
"""

from __future__ import annotations

import json
import re
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING, Any, Final

import sqlalchemy as sa
from launchwright.kernel import LaunchwrightError
from sqlalchemy import event
from sqlalchemy.engine import Connection, Result
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncSession
from sqlalchemy.orm import Session
from sqlalchemy.sql import Executable

if TYPE_CHECKING:
    from launchwright.config.services.reader import ConfigReader

#: The NOTIFY channel of the TS ``ConfigService``. A write notifies it with the key.
DEFAULT_CHANNEL = "lw_config"

_TABLE_NAME = re.compile(r"^[a-z_][a-z0-9_]*$")
#: A channel name that needs no quoting in ``LISTEN``. The TS ``CHANNEL_PATTERN`` is the same.
CHANNEL_PATTERN = re.compile(r"^[a-z_][a-z0-9_]*$")
_ROW = "key = :key and scope = :scope and scope_id = :scope_id"


class _Marker:
    def __init__(self, name: str) -> None:
        self._name = name

    def __repr__(self) -> str:
        return self._name


NO_ROW: Final = _Marker("NO_ROW")
"""The ``expected`` of a write that needs the scope to have no row yet."""

UNCHECKED: Final = _Marker("UNCHECKED")
"""The ``expected`` of a write with no compare: the default."""


def table_name(name: str, key: str) -> str:
    """``name`` when it is a plain lower case table name. Raise ``config.table.invalid``."""
    if not _TABLE_NAME.match(name):
        raise LaunchwrightError(
            "config.table.invalid",
            f'The config table name "{name}" must be lower case letters, digits and "_"',
            context={"key": key},
        )
    return name


@dataclass(frozen=True)
class ConfigTables:
    """The physical names of the override and audit tables, and the NOTIFY channel."""

    overrides: str = "config_overrides"
    audit: str = "config_audit"
    channel: str = DEFAULT_CHANNEL

    def __post_init__(self) -> None:
        table_name(self.overrides, "config.table")
        table_name(self.audit, "config.audit_table")
        if not CHANNEL_PATTERN.match(self.channel):
            raise LaunchwrightError(
                "config.channel",
                f'The config channel "{self.channel}" must be lower case letters, digits and "_"',
                context={"key": "config.channel"},
            )


@dataclass(frozen=True)
class ConfigChange:
    """One checked change of one override row. ``value`` is JSON text, or None to unset.

    With ``expect``, the row must hold ``expected`` (JSON text), or must not exist when
    ``expected`` is None.
    """

    key: str
    scope: str
    scope_id: str
    actor: str
    reason: str
    value: str | None
    tables: ConfigTables
    expect: bool = False
    expected: str | None = None


def expected_json(key: str, expected: Any) -> tuple[bool, str | None]:
    """The ``expect`` and ``expected`` fields of a change from the ``expected`` of a write."""
    if expected is UNCHECKED:
        return False, None
    if expected is NO_ROW:
        return True, None
    try:
        return True, json.dumps(expected)
    except (TypeError, ValueError) as error:
        raise LaunchwrightError(
            "config.value.invalid",
            f'The expected value of config key "{key}" is not JSON',
            context={"key": key},
        ) from error


def _params(change: ConfigChange) -> dict[str, Any]:
    return {
        "key": change.key,
        "scope": change.scope,
        "scope_id": change.scope_id,
        "actor": change.actor,
        "reason": change.reason,
    }


def _notify(change: ConfigChange, when: str = "") -> sa.TextClause:
    return sa.text(f"select pg_notify(:channel, :key){when}").bindparams(
        channel=change.tables.channel, key=change.key
    )


def build_set(change: ConfigChange, *, at: datetime) -> list[Executable]:
    """The audit row with the old value, the upsert at time ``at``, and the notify. No I/O."""
    t, a = change.tables.overrides, change.tables.audit
    audit = sa.text(
        f'insert into "{a}" (key, scope, scope_id, old_value, new_value, updated_by, reason) '
        f'values (:key, :scope, :scope_id, (select value from "{t}" where {_ROW} for update), '
        "cast(:value as jsonb), :actor, :reason)"
    )
    upsert = sa.text(
        f'insert into "{t}" (key, scope, scope_id, value, updated_by, reason, updated_at) '
        "values (:key, :scope, :scope_id, cast(:value as jsonb), :actor, :reason, :at) "
        "on conflict (key, scope, scope_id) do update set value = excluded.value, "
        "updated_by = excluded.updated_by, reason = excluded.reason, "
        "updated_at = excluded.updated_at"
    ).bindparams(sa.bindparam("at", at, type_=sa.DateTime(timezone=True)))
    params = {**_params(change), "value": change.value}
    return [audit.bindparams(**params), upsert.bindparams(**params), _notify(change)]


def build_unset(change: ConfigChange) -> list[Executable]:
    """The audit row and the notify when the row exists, then the delete. No I/O.

    The delete is the last statement. It returns a row when the scope had one.
    """
    t, a = change.tables.overrides, change.tables.audit
    audit = sa.text(
        f'insert into "{a}" (key, scope, scope_id, old_value, new_value, updated_by, reason) '
        f'select key, scope, scope_id, value, null, :actor, :reason from "{t}" where {_ROW} '
        "for update"
    )
    exists = f' where exists (select 1 from "{t}" where {_ROW})'
    delete = sa.text(f'delete from "{t}" where {_ROW} returning 1')
    params = _params(change)
    row = {k: params[k] for k in ("key", "scope", "scope_id")}
    return [
        audit.bindparams(**params),
        _notify(change, exists).bindparams(**row),
        delete.bindparams(**row),
    ]


def build_expect(change: ConfigChange) -> Executable:
    """The locked read that compares the row with ``change.expected``. Postgres compares the
    JSON values, so ``1`` and ``1.0`` are equal, and the key order of an object does not count."""
    t = change.tables.overrides
    return sa.text(
        f'select value = cast(:expected as jsonb) from "{t}" where {_ROW} for update'
    ).bindparams(
        key=change.key, scope=change.scope, scope_id=change.scope_id, expected=change.expected
    )


def _held(change: ConfigChange, result: Result[Any]) -> None:
    """Raise ``config.conflict`` when the row is not the one that the change expects."""
    found = result.first()
    if found is None if change.expected is None else found is not None and bool(found[0]):
        return
    raise LaunchwrightError(
        "config.conflict",
        f'Config key "{change.key}" changed: its {change.scope} row does not hold the '
        "expected value. Read it again and retry.",
        context={"key": change.key, "scope": change.scope, "scope_id": change.scope_id},
    )


def check_expected_sync(session: Session | Connection, change: ConfigChange) -> None:
    """Lock the row and raise ``config.conflict`` on a mismatch. No-op without ``expect``."""
    if change.expect:
        _held(change, run_statements_sync(session, [build_expect(change)], change.key))


async def check_expected(session: AsyncSession | AsyncConnection, change: ConfigChange) -> None:
    """The async form of ``check_expected_sync``."""
    if change.expect:
        _held(change, await run_statements(session, [build_expect(change)], change.key))


def _after_commit(
    session: Session | Connection | AsyncSession | AsyncConnection, apply: Callable[[], None]
) -> None:
    """Run ``apply`` once after the next commit of ``session``. A rollback first drops it.

    Each listener runs once. The one that did not run fires as a no-op at a later commit or
    rollback, then goes away.
    """
    target: Session | Connection | None
    if isinstance(session, AsyncSession):
        target = session.sync_session
    elif isinstance(session, AsyncConnection):
        target = session.sync_connection
    else:
        target = session
    if target is None:
        return
    done = [False]

    def commit(*_: Any) -> None:
        if not done[0]:
            done[0] = True
            apply()

    def rollback(*_: Any) -> None:
        done[0] = True

    on_commit, on_rollback = (
        ("after_commit", "after_rollback")
        if isinstance(target, Session)
        else ("commit", "rollback")
    )
    event.listen(target, on_commit, commit, once=True)
    event.listen(target, on_rollback, rollback, once=True)


def _failed(key: str, error: sa.exc.SQLAlchemyError) -> LaunchwrightError:
    return LaunchwrightError(
        "config.write",
        f'Cannot write config key "{key}": {type(error).__name__}',
        context={"key": key},
    )


def run_statements_sync(
    session: Session | Connection, statements: Sequence[Executable], key: str
) -> Result[Any]:
    """Execute ``statements`` in order and return the result of the last one."""
    try:
        results = [session.execute(s) for s in statements]
    except sa.exc.SQLAlchemyError as error:
        raise _failed(key, error) from error
    return results[-1]


async def run_statements(
    session: AsyncSession | AsyncConnection, statements: Sequence[Executable], key: str
) -> Result[Any]:
    """The async form of ``run_statements_sync``."""
    try:
        results = [await session.execute(s) for s in statements]
    except sa.exc.SQLAlchemyError as error:
        raise _failed(key, error) from error
    return results[-1]


def _deleted(result: Result[Any]) -> bool:
    return result.first() is not None


def set_sync(
    session: Session | Connection,
    reader: ConfigReader,
    key: str,
    value: Any,
    actor: str,
    reason: str,
    *,
    scope: str = "global",
    scope_id: str | None = None,
    expected: Any = UNCHECKED,
) -> None:
    """Check and write one override row, its audit row and the notify, in ``session``.

    ``expected`` is the value that the row must hold, or ``NO_ROW``: another value raises
    ``config.conflict``. After the commit of ``session``, ``reader`` reads the new value.
    """
    change = reader.plan_set(
        key, value, actor, reason, scope=scope, scope_id=scope_id, expected=expected
    )
    at = reader.clock.now()
    check_expected_sync(session, change)
    run_statements_sync(session, build_set(change, at=at), key)
    _after_commit(session, lambda: reader.apply_change(change, at))


async def set(
    session: AsyncSession | AsyncConnection,
    reader: ConfigReader,
    key: str,
    value: Any,
    actor: str,
    reason: str,
    *,
    scope: str = "global",
    scope_id: str | None = None,
    expected: Any = UNCHECKED,
) -> None:
    """The async form of ``set_sync``."""
    change = reader.plan_set(
        key, value, actor, reason, scope=scope, scope_id=scope_id, expected=expected
    )
    at = reader.clock.now()
    await check_expected(session, change)
    await run_statements(session, build_set(change, at=at), key)
    _after_commit(session, lambda: reader.apply_change(change, at))


def unset_sync(
    session: Session | Connection,
    reader: ConfigReader,
    key: str,
    actor: str,
    reason: str,
    *,
    scope: str = "global",
    scope_id: str | None = None,
    expected: Any = UNCHECKED,
) -> bool:
    """Delete the row of one scope with an audit row and the notify. False when it had none.

    ``expected`` is the value that the row must hold, or ``NO_ROW``: another value raises
    ``config.conflict``. After the commit of ``session``, ``reader`` reads the value without the
    row.
    """
    change = reader.plan_unset(
        key, actor, reason, scope=scope, scope_id=scope_id, expected=expected
    )
    check_expected_sync(session, change)
    deleted = _deleted(run_statements_sync(session, build_unset(change), key))
    _after_commit(session, lambda: reader.apply_change(change, reader.clock.now()))
    return deleted


async def unset(
    session: AsyncSession | AsyncConnection,
    reader: ConfigReader,
    key: str,
    actor: str,
    reason: str,
    *,
    scope: str = "global",
    scope_id: str | None = None,
    expected: Any = UNCHECKED,
) -> bool:
    """The async form of ``unset_sync``."""
    change = reader.plan_unset(
        key, actor, reason, scope=scope, scope_id=scope_id, expected=expected
    )
    await check_expected(session, change)
    deleted = _deleted(await run_statements(session, build_unset(change), key))
    _after_commit(session, lambda: reader.apply_change(change, reader.clock.now()))
    return deleted
