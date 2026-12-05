"""assign_role_sync writes a role assignment in the caller's transaction."""

from __future__ import annotations

import uuid
from typing import Any

import pytest
import sqlalchemy as sa
from launchwright.db.testing import SyncSessions
from launchwright.kernel import LaunchwrightError
from launchwright.rbac import OWNER_ROLE_ID, RbacTables, assign_role_sync
from sqlalchemy.orm import Session

TENANT_A = "0190f0f0-0000-7000-8000-00000000000a"
TENANT_B = "0190f0f0-0000-7000-8000-00000000000b"
LOCAL = "0190f0f0-0000-7000-8000-0000000000e2"

# The columns of the TS schema (`rbac/ts/src/schema.mts`).
DDL = """
CREATE TABLE "lwrbac_roles_{s}" (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid,
  slug text NOT NULL, label text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE "lwrbac_role_permissions_{s}" (
  role_id uuid NOT NULL REFERENCES "lwrbac_roles_{s}" (id) ON DELETE CASCADE,
  permission text NOT NULL, PRIMARY KEY (role_id, permission));
CREATE TABLE "lwrbac_user_roles_{s}" (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL,
  role_id uuid NOT NULL REFERENCES "lwrbac_roles_{s}" (id) ON DELETE CASCADE,
  tenant_id uuid, created_at timestamptz NOT NULL DEFAULT now());
"""


@pytest.fixture
def session(sync_db: SyncSessions) -> Session:
    """A session in the rolled-back transaction of ``sync_db``."""
    return sync_db()


@pytest.fixture
def tables(session: Session) -> RbacTables:
    """Empty rbac tables under unique names, in the transaction of ``session``."""
    suffix = uuid.uuid4().hex[:12]
    for statement in DDL.format(s=suffix).split(";"):
        if statement.strip():
            session.execute(sa.text(statement))
    keys = ("roles", "role_permissions", "user_roles")
    return RbacTables.named({key: f"lwrbac_{key}_{suffix}" for key in keys})


def _rows(session: Session, table: sa.Table, *columns: str) -> list[tuple[Any, ...]]:
    query = sa.select(*(table.c[c] for c in columns)).order_by(*(table.c[c] for c in columns))
    return [tuple(row) for row in session.execute(query)]


def _add_role(session: Session, tables: RbacTables, tenant_id: str | None) -> None:
    session.execute(
        sa.insert(tables.roles).values(id=LOCAL, tenant_id=tenant_id, slug="local", label="Local")
    )


def test_creates_the_owner_role_on_an_empty_table(session: Session, tables: RbacTables) -> None:
    assert assign_role_sync(session, "u1", OWNER_ROLE_ID, tenant_id=TENANT_A, tables=tables)
    roles = _rows(session, tables.roles, "id", "tenant_id", "slug", "label")
    assert roles == [(OWNER_ROLE_ID, None, "owner", "Owner")]
    users = _rows(session, tables.user_roles, "user_id", "role_id", "tenant_id")
    assert users == [("u1", OWNER_ROLE_ID, TENANT_A)]


def test_gives_false_for_an_assignment_that_exists(session: Session, tables: RbacTables) -> None:
    assert assign_role_sync(session, "u1", OWNER_ROLE_ID, tables=tables)
    assert not assign_role_sync(session, "u1", OWNER_ROLE_ID, tables=tables)
    assert assign_role_sync(session, "u1", OWNER_ROLE_ID, tenant_id=TENANT_A, tables=tables)
    users = _rows(session, tables.user_roles, "user_id", "role_id", "tenant_id")
    assert users == [("u1", OWNER_ROLE_ID, TENANT_A), ("u1", OWNER_ROLE_ID, None)]
    assert len(_rows(session, tables.roles, "id")) == 1


def test_assigns_a_tenant_role_in_its_own_tenant(session: Session, tables: RbacTables) -> None:
    _add_role(session, tables, TENANT_A)
    assert assign_role_sync(session, "u2", LOCAL, tables=tables)
    assert not assign_role_sync(session, "u2", LOCAL, tenant_id=TENANT_A, tables=tables)
    users = _rows(session, tables.user_roles, "user_id", "role_id", "tenant_id")
    assert users == [("u2", LOCAL, TENANT_A)]


def test_refuses_a_tenant_role_in_another_tenant(session: Session, tables: RbacTables) -> None:
    _add_role(session, tables, TENANT_A)
    with pytest.raises(LaunchwrightError) as caught:
        assign_role_sync(session, "u2", LOCAL, tenant_id=TENANT_B, tables=tables)
    assert caught.value.code == "rbac.role.tenant"
    assert caught.value.context == {
        "role_id": LOCAL,
        "role_tenant_id": TENANT_A,
        "tenant_id": TENANT_B,
    }
    assert _rows(session, tables.user_roles, "user_id") == []


def test_refuses_a_role_that_does_not_exist(session: Session, tables: RbacTables) -> None:
    with pytest.raises(LaunchwrightError) as caught:
        assign_role_sync(session, "u2", LOCAL, tables=tables)
    assert caught.value.code == "rbac.role.unknown"
    assert caught.value.context == {"role_id": LOCAL}
