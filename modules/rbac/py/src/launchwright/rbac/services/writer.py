"""The write side of rbac for an operator tool: a role assignment in the caller's transaction.

The rules are those of the TS ``RbacService.assign``, without the check that the actor holds
the leaves of the role: the caller holds database credentials, not a session.
"""

from __future__ import annotations

import sqlalchemy as sa
from launchwright.kernel import LaunchwrightError, uuid7
from launchwright.rbac.services.reader import OWNER_ROLE_ID, RbacTables
from sqlalchemy import orm
from sqlalchemy.dialects import postgresql

OWNER_SLUG = "owner"
OWNER_LABEL = "Owner"


def _ensure_owner_role(session: orm.Session | sa.Connection, tables: RbacTables) -> None:
    """Inserts the global owner role unless it exists, as ``RbacService.ensureOwnerRole``."""
    session.execute(
        postgresql.insert(tables.roles)
        .values(id=OWNER_ROLE_ID, tenant_id=None, slug=OWNER_SLUG, label=OWNER_LABEL)
        .on_conflict_do_nothing()
    )


def _role_tenant(
    session: orm.Session | sa.Connection, tables: RbacTables, role_id: str, tenant_id: str | None
) -> str | None:
    """The tenant of the assignment: the role's own tenant, else ``tenant_id``."""
    row = session.execute(
        sa.select(tables.roles.c.tenant_id).where(tables.roles.c.id == role_id)
    ).first()
    if row is None:
        raise LaunchwrightError(
            "rbac.role.unknown", f"no role with id {role_id}", context={"role_id": role_id}
        )
    role_tenant = None if row[0] is None else str(row[0])
    if role_tenant is not None and tenant_id is not None and role_tenant != tenant_id:
        raise LaunchwrightError(
            "rbac.role.tenant",
            f"role {role_id} belongs to tenant {role_tenant}, not to tenant {tenant_id}",
            context={"role_id": role_id, "role_tenant_id": role_tenant, "tenant_id": tenant_id},
        )
    return role_tenant or tenant_id


def assign_role_sync(
    session: orm.Session | sa.Connection,
    user_id: str,
    role_id: str,
    *,
    tenant_id: str | None = None,
    tables: RbacTables | None = None,
) -> bool:
    """Assigns ``role_id`` to ``user_id`` in the open transaction of ``session``. Never commits.

    ``tenant_id`` None with a global role gives a global assignment. The owner role row is
    created first when ``role_id`` is ``OWNER_ROLE_ID``. Gives True for a new assignment, False
    when one exists. Raises ``rbac.role.unknown`` and ``rbac.role.tenant``.
    """
    on = tables or RbacTables.named()
    if role_id == OWNER_ROLE_ID:
        _ensure_owner_role(session, on)
    tenant = _role_tenant(session, on, role_id, tenant_id)
    ur = on.user_roles
    in_tenant = ur.c.tenant_id.is_(None) if tenant is None else ur.c.tenant_id == tenant
    found = session.execute(
        sa.select(ur.c.id).where(ur.c.user_id == user_id, ur.c.role_id == role_id, in_tenant)
    ).first()
    if found is not None:
        return False
    session.execute(
        sa.insert(ur).values(id=uuid7(), user_id=user_id, role_id=role_id, tenant_id=tenant)
    )
    return True
