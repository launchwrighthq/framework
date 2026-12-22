"""A reader and writer of the dynamic config overrides with the precedence of the TS
``ConfigService``.

The registry comes from the config document that ``lw config export`` writes (format
``contracts/config.schema.json``), plus the keys and key families that Python code declares
(``config_key``). Each stored value is checked against the JSON Schema of its entry, then its
product check. The setting
``precedence`` orders the scopes (``precedence.py``). The default is the order of TS: a machine
row, then a row of each custom scope in the order of ``scopes``, then a tenant row, then the row
of the environment, then the global row, then the default. A key takes an environment, tenant or
custom row only when its entry names that scope.
"""

from __future__ import annotations

import asyncio
import json
import logging
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any

import sqlalchemy as sa
from jsonschema import Draft202012Validator
from jsonschema.exceptions import SchemaError
from launchwright.config.services.flags import Flags
from launchwright.config.services.precedence import resolve_precedence
from launchwright.config.services.registry import (
    BUILTIN_SCOPES,
    ConfigDocEntry,
    ConfigRegistry,
    checked_options,
    family_parts_of,
)
from launchwright.config.services.scoped import ScopedReader
from launchwright.config.services.writer import (
    DEFAULT_CHANNEL,
    UNCHECKED,
    ConfigChange,
    ConfigTables,
    build_set,
    build_unset,
    check_expected,
    expected_json,
    run_statements,
)
from launchwright.kernel import Clock, LaunchwrightError, SystemClock, message_of
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.sql import Executable

DOCUMENT_VERSION = 1
"""The ``version`` of a config document."""

SCOPES = BUILTIN_SCOPES

_log = logging.getLogger("launchwright.config")


@dataclass(frozen=True)
class StoredRow:
    """One override row as the cache holds it. An invalid row keeps its error."""

    scope: str
    scope_id: str
    value: Any
    error: str | None
    updated_by: str
    updated_at: datetime
    reason: str


def load_config_document(path: str | Path) -> dict[str, ConfigDocEntry]:
    """Read a config document. Raises ``config.document`` for a file that is not one."""
    file = Path(path)
    try:
        data = json.loads(file.read_text())
    except (OSError, json.JSONDecodeError) as error:
        raise LaunchwrightError(
            "config.document",
            f"Cannot read the config document {file}: {error}",
            context={"path": str(file)},
        ) from error
    if not isinstance(data, dict) or data.get("version") != DOCUMENT_VERSION:
        raise LaunchwrightError(
            "config.document",
            f"{file} is not a config document of version {DOCUMENT_VERSION}.",
            context={"path": str(file)},
        )
    return parse_config_document(data)


def parse_config_document(data: Mapping[str, Any]) -> dict[str, ConfigDocEntry]:
    """The entries of a parsed config document, by key."""
    entries: dict[str, ConfigDocEntry] = {}
    for raw in data.get("entries", []):
        try:
            entries[raw["key"]] = _entry_of(raw)
        except (KeyError, TypeError, SchemaError) as error:
            raise LaunchwrightError(
                "config.document",
                f"A config document entry is invalid: {error}",
                context={"entry": str(raw)[:200]},
            ) from error
    return entries


def _entry_of(raw: Mapping[str, Any]) -> ConfigDocEntry:
    """One entry of the document. ``scopes``, when present, lists every scope besides global and
    machine. Without it, a ``tenant`` entry takes tenant rows only. A key with ``{name}``
    segments is a family, ``parts`` restricts some of its parts, and ``defaults`` gives the
    default of some member keys. ``merge`` is ``min`` or ``max``."""
    schema = dict(raw["schema"])
    Draft202012Validator.check_schema(schema)
    listed = raw.get("scopes")
    scopes: tuple[str, ...] = (
        tuple(str(scope) for scope in listed)
        if listed is not None
        else ("tenant",) if raw["scope"] == "tenant" else ()
    )
    entry = ConfigDocEntry(
        key=raw["key"],
        module=raw["module"],
        scope=raw["scope"],
        schema=schema,
        default=raw.get("default"),
        has_default="default" in raw,
        summary=raw["summary"],
        restart=bool(raw.get("restart", False)),
        validator=Draft202012Validator(schema),
        scopes=scopes,
        family="{" in raw["key"],
        parts=family_parts_of(raw["key"], raw.get("parts") or {}),
        defaults=dict(raw.get("defaults") or {}),
        merge=raw.get("merge"),
    )
    return checked_options(entry)


def overrides_table(name: str = "config_overrides") -> sa.TableClause:
    """The override table under its physical name (the table map can rename it)."""
    return sa.table(
        name,
        sa.column("key", sa.Text),
        sa.column("scope", sa.Text),
        sa.column("scope_id", sa.Text),
        sa.column("value", JSONB),
        sa.column("updated_by", sa.Text),
        sa.column("updated_at", sa.DateTime(timezone=True)),
        sa.column("reason", sa.Text),
    )


class ConfigReader:
    """Reads the dynamic config overrides into a cache, and writes them. ``get`` reads the cache.

    - A row whose value fails the schema or the check caches its error and logs
      ``config.stored.invalid`` once per key and value. ``get`` reads as if the row did not
      exist, and ``get_or_throw`` raises ``config.stored.invalid`` when the row would win.
    - A key with ``merge`` reads the least (``min``) or the greatest (``max``) valid value of the
      rows that apply.
    - A key with ``restart: true`` keeps the rows of the first refresh. A write is stored and
      takes effect after a restart.
    - Keys that are not in the registry (secret keys among them) raise ``config.key.unknown``.
    - ``scopes`` names the custom scopes, first one first, for example ``("account", "group")``.
    - ``environment`` is the scope id of the ``environment`` rows of this process, for example
      ``production``. A read uses another one when ``scope_ids`` names it.
    - ``precedence`` orders every scope, the winner first, for example
      ``("account", "group", "machine", "global")``. ``self.precedence`` holds the full order.
    """

    def __init__(
        self,
        engine: AsyncEngine,
        entries: Mapping[str, ConfigDocEntry] | ConfigRegistry,
        *,
        machine_id: str,
        environment: str | None = None,
        table: str = "config_overrides",
        audit_table: str = "config_audit",
        channel: str = DEFAULT_CHANNEL,
        scopes: Sequence[str] = (),
        precedence: Sequence[str] | None = None,
        clock: Clock | None = None,
    ) -> None:
        self._engine = engine
        self.registry = (
            entries if isinstance(entries, ConfigRegistry) else ConfigRegistry(entries.values())
        )
        self.machine_id = machine_id
        self.environment = environment
        self.tables = ConfigTables(table, audit_table, channel)
        self._table = overrides_table(table)
        resolved = resolve_precedence(scopes, precedence)
        self.scopes = resolved.custom
        self.precedence = resolved.order
        self.clock: Clock = clock or SystemClock()
        self._rows: dict[str, dict[tuple[str, str], StoredRow]] = {}
        self._logged: set[tuple[str, str]] = set()
        self._loaded = False
        self._loading = asyncio.Lock()
        self.flags = Flags(self)
        """The feature flags: ``reader.flags.enabled(key, FlagActor(user_id=...))``."""

    @property
    def engine(self) -> AsyncEngine:
        """The engine of the reads, the writes and the ``LISTEN`` connection."""
        return self._engine

    @property
    def entries(self) -> Mapping[str, ConfigDocEntry]:
        """The plain keys of the registry, without the families."""
        return self.registry.keys

    async def refresh(self) -> list[str]:
        """Read every row again. Returns the keys whose rows changed."""
        async with self._loading:
            fresh = self._stored(await self._fetch(sa.select(self._table).where(self._here())))
            if self._loaded:
                for key in set(self._rows) | set(fresh):
                    entry = self.registry.find(key)
                    if entry is None or not entry.restart:
                        continue
                    if key in self._rows:
                        fresh[key] = self._rows[key]
                    else:
                        fresh.pop(key, None)
            changed = sorted(
                k for k in set(self._rows) | set(fresh) if self._rows.get(k) != fresh.get(k)
            )
            self._rows = fresh
            self._loaded = True
            return changed

    async def refresh_key(self, key: str) -> bool:
        """Read the rows of one key again, as a NOTIFY of ``key`` asks. True when they changed.

        A key that the registry does not know, and a restart key after the first refresh, keep
        the cache.
        """
        entry = self.registry.find(key)
        if entry is None or (entry.restart and self._loaded):
            return False
        t = self._table
        async with self._loading:
            query = sa.select(t).where(t.c["key"] == key, self._here())
            fresh = self._stored(await self._fetch(query)).get(key)
            before = self._rows.get(key)
            if fresh:
                self._rows[key] = fresh
            else:
                self._rows.pop(key, None)
            return before != fresh

    def _here(self) -> sa.ColumnElement[bool]:
        """The rows that apply to this machine: every row but the rows of other machines."""
        t = self._table
        return sa.or_(t.c.scope != "machine", t.c.scope_id == self.machine_id)

    async def _fetch(self, query: sa.Select[Any]) -> Sequence[sa.RowMapping]:
        try:
            async with self._engine.connect() as conn:
                rows: Sequence[sa.RowMapping] = (await conn.execute(query)).mappings().all()
                return rows
        except sa.exc.SQLAlchemyError as error:
            raise LaunchwrightError(
                "config.load",
                f"Cannot read the config overrides: {error}",
                context={"table": self._table.name},
            ) from error

    def _stored(
        self, result: Sequence[sa.RowMapping]
    ) -> dict[str, dict[tuple[str, str], StoredRow]]:
        """The cache rows of ``result``. A key or a scope that the reader does not know is left
        out, and an invalid value keeps its error."""
        known = {*BUILTIN_SCOPES, *self.scopes}
        fresh: dict[str, dict[tuple[str, str], StoredRow]] = {}
        for r in result:
            entry = self.registry.find(r["key"])
            if entry is None or r["scope"] not in known:
                continue
            error_text = entry.check(r["value"])
            if error_text is not None:
                self._log_invalid(r, error_text)
            row = StoredRow(
                scope=r["scope"],
                scope_id=r["scope_id"],
                value=None if error_text else r["value"],
                error=error_text,
                updated_by=r["updated_by"],
                updated_at=r["updated_at"],
                reason=r["reason"],
            )
            fresh.setdefault(r["key"], {})[(row.scope, row.scope_id)] = row
        return fresh

    def _log_invalid(self, r: sa.RowMapping, error_text: str) -> None:
        """Log ``config.stored.invalid`` the first time a key holds this invalid value."""
        seen = (r["key"], json.dumps(r["value"], sort_keys=True))
        if seen in self._logged:
            return
        self._logged.add(seen)
        _log.warning(
            "config.stored.invalid",
            extra={
                "key": r["key"],
                "scope": r["scope"],
                "scope_id": r["scope_id"],
                "error": error_text,
            },
        )

    async def run(self, interval: float) -> None:
        """Refresh every ``interval`` seconds until cancelled. A failed refresh logs a warning."""
        while True:
            await self.clock.sleep(interval)
            try:
                await self.refresh()
            except LaunchwrightError as error:
                _log.warning(
                    "config: refresh failed, the cache keeps the last values",
                    extra={"error": message_of(error)},
                )

    def entry(self, key: str) -> ConfigDocEntry:
        """The entry of a key or of its family. Raise ``config.key.unknown``."""
        return self.registry.entry(key)

    def stored_keys(self, prefix: str = "") -> list[str]:
        """The keys with a stored row in the cache that start with ``prefix``, sorted. It also
        names the member keys of a family, which the registry does not list. The row of a key can
        belong to another scope id: ``winner`` tells which row is in force."""
        return sorted(key for key in self._rows if key.startswith(prefix))

    def winner(
        self,
        key: str,
        tenant_id: str | None = None,
        scope_ids: Mapping[str, str] | None = None,
    ) -> StoredRow | None:
        """The valid row in force for ``key``, or None when the default applies. ``scope_ids``
        gives the id of each custom scope of the read, for example ``{"account": "a1"}``."""
        return self._resolve(key, tenant_id, scope_ids)[0]

    def invalid_row(
        self,
        key: str,
        tenant_id: str | None = None,
        scope_ids: Mapping[str, str] | None = None,
    ) -> StoredRow | None:
        """The invalid row that a read of ``key`` skips where it would win, or None."""
        return self._resolve(key, tenant_id, scope_ids)[1]

    def _resolve(
        self, key: str, tenant_id: str | None, scope_ids: Mapping[str, str] | None
    ) -> tuple[StoredRow | None, StoredRow | None]:
        """The valid row in force and the invalid row that the read skips, each or None.

        Without ``merge``, the first valid row in precedence order wins, and the skipped row is
        the first row when it is invalid. With ``merge``, the least or the greatest valid value
        wins (the first one on a tie), and the skipped row is the first invalid row.
        """
        entry = self.entry(key)
        rows = self._rows.get(key, {})
        ids = scope_ids or {}
        seen: list[StoredRow] = []
        for scope in self.precedence:
            row_id = self._read_id(entry, scope, tenant_id, ids)
            found = None if row_id is None else rows.get((scope, row_id))
            if found is not None:
                seen.append(found)
        valid = [row for row in seen if row.error is None]
        if entry.merge is None:
            skipped = seen[0] if seen and seen[0].error is not None else None
            return (valid[0] if valid else None), skipped
        invalid = next((row for row in seen if row.error is not None), None)
        if not valid:
            return None, invalid
        values = [row.value for row in valid]
        best = min(values) if entry.merge == "min" else max(values)
        return valid[values.index(best)], invalid

    def _read_id(
        self,
        entry: ConfigDocEntry,
        scope: str,
        tenant_id: str | None,
        scope_ids: Mapping[str, str],
    ) -> str | None:
        """The scope id of the row of ``scope`` that a read looks at, or None for no row."""
        if scope == "global":
            return ""
        if scope == "machine":
            return self.machine_id
        given = tenant_id if scope == "tenant" else scope_ids.get(scope)
        if scope == "environment":
            given = given or self.environment
        return given if given and entry.takes(scope) else None

    def for_scope(self, *, tenant: str | None = None, **scope_ids: str | None) -> ScopedReader:
        """A view that reads with these ids, for example ``for_scope(account="a1", group="g1")``.

        Each name is a custom scope of the reader, or ``environment`` for another environment than
        the one of the reader. Raise ``config.scope.invalid`` for another one.
        """
        for scope in scope_ids:
            if scope != "environment" and scope not in self.scopes:
                raise LaunchwrightError(
                    "config.scope.invalid",
                    f'Unknown config scope "{scope}". Use tenant, environment or '
                    f"{', '.join(self.scopes) or 'no custom scope'}.",
                    context={"scope": scope},
                )
        ids = {scope: value for scope, value in scope_ids.items() if value}
        return ScopedReader(self, tenant, ids)

    def get(
        self,
        key: str,
        *,
        tenant_id: str | None = None,
        scope_ids: Mapping[str, str] | None = None,
    ) -> Any:
        """The value in force. An invalid row reads as if it did not exist. Without a valid
        row, the fallback of the key gives the value, else the default of the member key, else
        the default."""
        row = self.winner(key, tenant_id, scope_ids)
        return self.entry(key).default_for(key) if row is None else row.value

    def get_or_throw(
        self,
        key: str,
        *,
        tenant_id: str | None = None,
        scope_ids: Mapping[str, str] | None = None,
    ) -> Any:
        """Like ``get``, but an invalid row that would win raises ``config.stored.invalid``."""
        row, invalid = self._resolve(key, tenant_id, scope_ids)
        if invalid is not None:
            raise LaunchwrightError(
                "config.stored.invalid",
                f'The stored {invalid.scope} value of config key "{key}" is invalid: '
                f"{invalid.error}",
                context={"key": key, "scope": invalid.scope, "scope_id": invalid.scope_id},
            )
        return self.entry(key).default_for(key) if row is None else row.value

    def plan_set(
        self,
        key: str,
        value: Any,
        actor: str,
        reason: str,
        *,
        scope: str = "global",
        scope_id: str | None = None,
        expected: Any = UNCHECKED,
    ) -> ConfigChange:
        """The checked change that writes ``value``. Raise ``config.value.invalid``,
        ``config.actor.missing``, ``config.reason.missing`` and ``config.scope.*``.

        ``expected`` is the value that the row of the scope must hold, or ``NO_ROW``. The write
        then compares it in its transaction and raises ``config.conflict`` on a mismatch.
        """
        entry = self._writable(key, actor, reason)
        target_id = self._target(entry, key, scope, scope_id)
        try:
            text = json.dumps(value)
        except (TypeError, ValueError) as error:
            raise LaunchwrightError(
                "config.value.invalid",
                f'The value of config key "{key}" is not JSON',
                context={"key": key},
            ) from error
        problem = entry.check(json.loads(text))
        if problem is not None:
            raise LaunchwrightError(
                "config.value.invalid",
                f'Invalid value for config key "{key}": {problem}',
                context={"key": key},
            )
        return ConfigChange(
            key, scope, target_id, actor, reason, text, self.tables, *expected_json(key, expected)
        )

    def plan_unset(
        self,
        key: str,
        actor: str,
        reason: str,
        *,
        scope: str = "global",
        scope_id: str | None = None,
        expected: Any = UNCHECKED,
    ) -> ConfigChange:
        """The checked change that deletes the row of one scope. ``expected`` is the value that
        the row must hold, or ``NO_ROW``, as in ``plan_set``."""
        entry = self._writable(key, actor, reason)
        target_id = self._target(entry, key, scope, scope_id)
        return ConfigChange(
            key, scope, target_id, actor, reason, None, self.tables, *expected_json(key, expected)
        )

    async def set(
        self,
        key: str,
        value: Any,
        actor: str,
        reason: str,
        *,
        scope: str = "global",
        scope_id: str | None = None,
        expected: Any = UNCHECKED,
    ) -> None:
        """Validate ``value``, upsert the row, append an audit row and NOTIFY, in a new
        transaction. ``writer.set`` does the same in the caller's transaction. With
        ``expected``, a row that holds another value raises ``config.conflict``."""
        change = self.plan_set(
            key, value, actor, reason, scope=scope, scope_id=scope_id, expected=expected
        )
        at = self.clock.now()
        await self._commit(change, build_set(change, at=at))
        self.apply_change(change, at)

    async def reset(
        self,
        key: str,
        actor: str,
        reason: str,
        *,
        scope: str = "global",
        scope_id: str | None = None,
        expected: Any = UNCHECKED,
    ) -> bool:
        """Delete the row of one scope, append an audit row and NOTIFY. False when the scope had
        no row. ``writer.unset`` does the same in the caller's transaction. With ``expected``, a
        row that holds another value raises ``config.conflict``."""
        change = self.plan_unset(
            key, actor, reason, scope=scope, scope_id=scope_id, expected=expected
        )
        existed = await self._commit(change, build_unset(change))
        if existed:
            self.apply_change(change, self.clock.now())
        return existed

    def apply_change(self, change: ConfigChange, at: datetime) -> None:
        """Put a committed change into the cache, so this process reads its own write at once.

        A restart key and the row of another machine keep the cache. The runners of ``writer``
        call it after the commit of the caller.
        """
        if self.entry(change.key).restart or not self._cached(change.scope, change.scope_id):
            return
        slot = (change.scope, change.scope_id)
        if change.value is not None:
            row = StoredRow(*slot, json.loads(change.value), None, change.actor, at, change.reason)
            self._rows.setdefault(change.key, {})[slot] = row
            return
        rows = self._rows.get(change.key, {})
        rows.pop(slot, None)
        if not rows:
            self._rows.pop(change.key, None)

    async def _commit(self, change: ConfigChange, statements: Sequence[Executable]) -> bool:
        """Run ``statements`` in a new transaction. True when the last one returned a row."""
        try:
            async with self._engine.begin() as conn:
                await check_expected(conn, change)
                result = await run_statements(conn, statements, change.key)
                return result.first() is not None
        except sa.exc.SQLAlchemyError as error:
            raise LaunchwrightError(
                "config.write",
                f'Cannot write config key "{change.key}": {type(error).__name__}',
                context={"key": change.key, "table": self._table.name},
            ) from error

    def _cached(self, scope: str, scope_id: str) -> bool:
        return scope != "machine" or scope_id == self.machine_id

    def _writable(self, key: str, actor: str, reason: str) -> ConfigDocEntry:
        entry = self.entry(key)
        if not actor.strip():
            raise LaunchwrightError(
                "config.actor.missing",
                f'A change of config key "{key}" needs an actor.',
                context={"key": key},
            )
        if not reason.strip():
            raise LaunchwrightError(
                "config.reason.missing",
                f'A change of config key "{key}" needs a reason.',
                context={"key": key},
            )
        return entry

    def _target(self, entry: ConfigDocEntry, key: str, scope: str, scope_id: str | None) -> str:
        if scope == "global":
            if scope_id:
                raise LaunchwrightError(
                    "config.scope.invalid",
                    f'A global row of config key "{key}" takes no scope id.',
                    context={"key": key},
                )
            return ""
        if scope == "machine":
            return scope_id or self.machine_id
        if scope not in BUILTIN_SCOPES and scope not in self.scopes:
            raise LaunchwrightError(
                "config.scope.invalid",
                f'Unknown config scope "{scope}". Use '
                f"{', '.join((*BUILTIN_SCOPES, *self.scopes))}.",
                context={"key": key},
            )
        if not entry.takes(scope):
            raise LaunchwrightError(
                "config.scope.denied",
                f'Config key "{key}" takes no {scope} row.',
                context={"key": key, "scope": scope},
            )
        target_id = scope_id or (self.environment if scope == "environment" else None)
        if not target_id:
            raise LaunchwrightError(
                "config.scope.invalid",
                f'A {scope} row of config key "{key}" needs the {scope} id.',
                context={"key": key},
            )
        return target_id
