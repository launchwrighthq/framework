"""The pool tables of the proxy module, in SQLAlchemy core.

Drizzle owns the schema: ``ts/src/schema.mts`` defines the same tables, and ``lw db migrate``
creates them. Python never migrates. ``fixtures/schema/pool-snapshot.json`` is the db module
snapshot of the Drizzle tables, and ``tests/unit/test_tables.py`` checks these tables against
it. Index names follow the Drizzle default ``<table>_<columns>_index``.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any

import sqlalchemy as sa

#: The physical names when the table map of section ``db.tables.proxy`` renames nothing.
DEFAULT_NAMES = {"exits": "proxy_exits", "assignments": "proxy_assignments", "bans": "proxy_bans"}


@dataclass(frozen=True)
class ProxyTables:
    metadata: sa.MetaData
    exits: sa.Table
    assignments: sa.Table
    bans: sa.Table


def _index(table: str, *columns: str) -> str:
    return f"{table}_{'_'.join(columns)}_index"


def proxy_tables(
    exits: str = DEFAULT_NAMES["exits"],
    assignments: str = DEFAULT_NAMES["assignments"],
    bans: str = DEFAULT_NAMES["bans"],
) -> ProxyTables:
    """The three tables under the given physical names. ``exits.secret`` holds the password
    sealed by the ``secrets`` sealed box with the AAD ``proxy.exits.secret:<id>``."""
    metadata = sa.MetaData()
    tz = sa.DateTime(timezone=True)
    now = sa.text("now()")
    exit_table = sa.Table(
        exits,
        metadata,
        sa.Column("id", sa.Text, primary_key=True),
        sa.Column("profile", sa.Text, nullable=False),
        sa.Column("driver", sa.Text, nullable=False),
        sa.Column("plan", sa.Text),
        sa.Column("external_id", sa.Text, nullable=False),
        sa.Column("scheme", sa.Text, nullable=False),
        sa.Column("host", sa.Text, nullable=False),
        sa.Column("port", sa.Integer, nullable=False),
        sa.Column("exit_ip", sa.Text),
        sa.Column("country", sa.Text),
        sa.Column("username", sa.Text),
        sa.Column("secret", sa.Text),
        sa.Column("valid", sa.Boolean, nullable=False, server_default=sa.text("true")),
        sa.Column("expires_at", tz),
        sa.Column("revision", sa.Integer, nullable=False, server_default=sa.text("1")),
        sa.Column("last_seen_at", tz, nullable=False, server_default=now),
        sa.Column("created_at", tz, nullable=False, server_default=now),
        sa.Column("updated_at", tz, nullable=False, server_default=now),
        sa.Index(_index(exits, "profile", "external_id"), "profile", "external_id", unique=True),
        sa.Index(
            _index(exits, "profile", "country"),
            "profile",
            "country",
            postgresql_where=sa.text("valid"),
        ),
    )
    assignment_table = sa.Table(
        assignments,
        metadata,
        sa.Column("id", sa.BigInteger, primary_key=True, autoincrement=True),
        sa.Column("exit_id", sa.Text, sa.ForeignKey(f"{exits}.id"), nullable=False),
        sa.Column("task", sa.Text, nullable=False),
        sa.Column("holder", sa.Text, nullable=False),
        sa.Column("assigned_at", tz, nullable=False),
        sa.Column("released_at", tz),
        sa.Column("release_reason", sa.Text),
    )
    a = assignment_table.c
    sa.Index(
        _index(assignments, "task", "holder"),
        a.task,
        a.holder,
        unique=True,
        postgresql_where=sa.text("released_at is null"),
    )
    sa.Index(
        _index(assignments, "task", "exit_id"),
        a.task,
        a.exit_id,
        postgresql_where=sa.text("released_at is null"),
    )
    sa.Index(
        _index(assignments, "task", "holder", "released_at"),
        a.task,
        a.holder,
        a.released_at.desc(),
    )
    ban_table = sa.Table(
        bans,
        metadata,
        sa.Column("exit_id", sa.Text, sa.ForeignKey(f"{exits}.id"), nullable=False),
        sa.Column("task", sa.Text, nullable=False),
        sa.Column("subject", sa.Text, nullable=False, server_default=sa.text("''")),
        sa.Column("reason", sa.Text, nullable=False),
        sa.Column("banned_at", tz, nullable=False),
        sa.PrimaryKeyConstraint("exit_id", "task", "subject"),
    )
    return ProxyTables(metadata, exit_table, assignment_table, ban_table)


def tables_from_settings(db: Mapping[str, Any]) -> ProxyTables:
    """The tables under the physical names of section ``db.tables.proxy``, as TS reads them."""
    names = (db.get("tables") or {}).get("proxy") or {}
    pick = {k: names[k] if isinstance(names.get(k), str) else v for k, v in DEFAULT_NAMES.items()}
    return proxy_tables(**pick)
