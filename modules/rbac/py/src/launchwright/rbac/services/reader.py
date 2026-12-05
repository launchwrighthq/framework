"""The read side of rbac: the leaves that a user holds, over the tables that TS writes.

The rules are those of the TS ``RbacStore``:

- A user holds the union of the leaves of all their roles.
- An assignment with ``tenant_id`` NULL applies in every tenant. An assignment with a tenant
  applies only in that tenant. No tenant given: global assignments only.
- The ``owner`` role holds every leaf. Python has no permission registry, so ``Permissions``
  marks it with ``owner`` and ``in`` answers True for every leaf.

``RbacReader`` reads through an ``AsyncSession``, ``SyncRbacReader`` through a ``Session`` or a
``Connection``. Both run the statements of ``build_role_ids`` and ``build_permissions``.
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from dataclasses import dataclass

import sqlalchemy as sa
from launchwright.kernel import LaunchwrightError
from sqlalchemy import orm
from sqlalchemy.dialects import postgresql
from sqlalchemy.ext.asyncio import AsyncSession

OWNER_ROLE_ID = "00000000-0000-0000-0000-000000000001"
LEAF = re.compile(r"^[a-z][a-z0-9_-]*(\.[a-z][a-z0-9_-]*)+$")
KEYS = ("roles", "role_permissions", "user_roles")


@dataclass(frozen=True)
class RbacTables:
    """The three rbac tables. Only the columns that the reader and ``assign_role_sync`` need."""

    roles: sa.Table
    role_permissions: sa.Table
    user_roles: sa.Table

    @classmethod
    def named(cls, names: Mapping[str, str] | None = None) -> RbacTables:
        """Tables with the physical names of ``names`` (table key to name), else ``rbac_<key>``."""
        given = dict(names or {})
        unknown = sorted(set(given) - set(KEYS))
        if unknown:
            raise LaunchwrightError(
                "rbac.tables.unknown",
                f"rbac has no table key {', '.join(unknown)}; the keys are {', '.join(KEYS)}",
                context={"unknown": unknown},
            )
        name = {key: given.get(key, f"rbac_{key}") for key in KEYS}
        meta = sa.MetaData()
        uuid = postgresql.UUID(as_uuid=False)
        return cls(
            roles=sa.Table(
                name["roles"],
                meta,
                sa.Column("id", uuid, primary_key=True),
                sa.Column("tenant_id", uuid, nullable=True),
                sa.Column("slug", sa.Text),
                sa.Column("label", sa.Text),
            ),
            role_permissions=sa.Table(
                name["role_permissions"],
                meta,
                sa.Column("role_id", uuid, primary_key=True),
                sa.Column("permission", sa.Text, primary_key=True),
            ),
            user_roles=sa.Table(
                name["user_roles"],
                meta,
                sa.Column("id", uuid, primary_key=True),
                sa.Column("user_id", sa.Text),
                sa.Column("role_id", uuid),
                sa.Column("tenant_id", uuid, nullable=True),
            ),
        )

    @classmethod
    def from_snapshot(cls, tables: Mapping[str, sa.Table]) -> RbacTables:
        """The tables of ``launchwright.db.load_tables`` (keyed by identifier ``rbac_<key>``)."""
        missing = [f"rbac_{key}" for key in KEYS if f"rbac_{key}" not in tables]
        if missing:
            raise LaunchwrightError(
                "rbac.tables.missing",
                f"the snapshot has no table {', '.join(missing)}; "
                "run `lw db schema` with module rbac",
                context={"missing": missing},
            )
        return cls(
            roles=tables["rbac_roles"],
            role_permissions=tables["rbac_role_permissions"],
            user_roles=tables["rbac_user_roles"],
        )


@dataclass(frozen=True)
class Permissions:
    """The leaves of a user in one scope. ``owner`` True: every leaf."""

    leaves: frozenset[str]
    owner: bool = False

    def __contains__(self, permission: object) -> bool:
        return self.owner or permission in self.leaves


def _in_scope(
    column: sa.ColumnElement[str | None], tenant_id: str | None
) -> sa.ColumnElement[bool]:
    if tenant_id is None:
        return column.is_(None)
    return sa.or_(column.is_(None), column == tenant_id)


def check_leaf(permission: str) -> None:
    """Raise ``rbac.permission.malformed`` for a string that is not ``area.verb``."""
    if not LEAF.match(permission):
        raise LaunchwrightError(
            "rbac.permission.malformed",
            f'permission "{permission}" is not a leaf "area.verb"',
            context={"permission": permission},
        )


def build_role_ids(tables: RbacTables, user_id: str, tenant_id: str | None) -> sa.Select[str]:
    """The select of the ids of the roles of a user in ``tenant_id``, with the global ones."""
    ur, r = tables.user_roles, tables.roles
    return (
        sa.select(r.c.id)
        .select_from(ur.join(r, r.c.id == ur.c.role_id))
        .where(
            ur.c.user_id == user_id,
            _in_scope(ur.c.tenant_id, tenant_id),
            _in_scope(r.c.tenant_id, tenant_id),
        )
    )


def build_permissions(tables: RbacTables, role_ids: set[str]) -> sa.Select[str]:
    """The select of the leaves of the roles ``role_ids``."""
    rp = tables.role_permissions
    return sa.select(rp.c.permission).where(rp.c.role_id.in_(role_ids))


class RbacReader:
    """Reads the leaves of users through one ``AsyncSession``. It never writes."""

    def __init__(self, session: AsyncSession, tables: RbacTables | None = None) -> None:
        self.session = session
        self.tables = tables or RbacTables.named()

    async def role_ids_of(self, user_id: str, tenant_id: str | None = None) -> set[str]:
        """The ids of the roles of a user in ``tenant_id``, with the global assignments."""
        rows = await self.session.scalars(build_role_ids(self.tables, user_id, tenant_id))
        return {str(row) for row in rows.all()}

    async def permissions_of(self, user_id: str, tenant_id: str | None = None) -> Permissions:
        """The leaves of a user in ``tenant_id``. No tenant: global assignments only."""
        ids = await self.role_ids_of(user_id, tenant_id)
        if not ids:
            return Permissions(frozenset())
        rows = await self.session.scalars(build_permissions(self.tables, ids))
        return Permissions(frozenset(rows.all()), owner=OWNER_ROLE_ID in ids)

    async def can(self, user_id: str, permission: str, tenant_id: str | None = None) -> bool:
        """True when the user holds ``permission`` in ``tenant_id``.

        Raises ``rbac.permission.malformed`` for a string that is not ``area.verb``.
        """
        check_leaf(permission)
        return permission in await self.permissions_of(user_id, tenant_id)


class SyncRbacReader:
    """Reads the leaves of users through one ``Session`` or ``Connection``. It never writes.

    The reads run in the open transaction of ``session``, so they see its rows that are not
    committed yet. The rules and the errors are those of ``RbacReader``.
    """

    def __init__(
        self, session: orm.Session | sa.Connection, tables: RbacTables | None = None
    ) -> None:
        self.session = session
        self.tables = tables or RbacTables.named()

    def role_ids_of(self, user_id: str, tenant_id: str | None = None) -> set[str]:
        """The ids of the roles of a user in ``tenant_id``, with the global assignments."""
        rows = self.session.scalars(build_role_ids(self.tables, user_id, tenant_id))
        return {str(row) for row in rows.all()}

    def permissions_of(self, user_id: str, tenant_id: str | None = None) -> Permissions:
        """The leaves of a user in ``tenant_id``. No tenant: global assignments only."""
        ids = self.role_ids_of(user_id, tenant_id)
        if not ids:
            return Permissions(frozenset())
        rows = self.session.scalars(build_permissions(self.tables, ids))
        return Permissions(frozenset(rows.all()), owner=OWNER_ROLE_ID in ids)

    def can(self, user_id: str, permission: str, tenant_id: str | None = None) -> bool:
        """True when the user holds ``permission`` in ``tenant_id``.

        Raises ``rbac.permission.malformed`` for a string that is not ``area.verb``.
        """
        check_leaf(permission)
        return permission in self.permissions_of(user_id, tenant_id)
