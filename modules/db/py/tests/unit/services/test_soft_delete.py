"""The soft delete and personal markers of a table from the snapshot, without a database."""

import importlib.util
from pathlib import Path

import pytest
import sqlalchemy as sa
from launchwright.db import (
    erase_rows,
    is_soft_delete,
    personal_columns,
    read_snapshot,
    render_tables_py,
    scoped,
    with_deleted,
)
from launchwright.db.services.tables import build_table
from launchwright.kernel import LaunchwrightError
from sqlalchemy.ext.asyncio import AsyncSession

from ...support.soft_delete_snapshot import members_snapshot

TENANT = "0190f0f0-0000-7000-8000-0000000000a1"


def _members() -> sa.Table:
    snapshot = read_snapshot(members_snapshot("club_members"))
    return build_table(snapshot.tables[0], sa.MetaData())


def test_build_table_carries_the_markers_in_info() -> None:
    members = _members()
    assert is_soft_delete(members)
    assert personal_columns(members) == {"email": "hash", "phone": "null", "extra": "json-null"}
    plain = sa.Table("plain", sa.MetaData(), sa.Column("id", sa.Integer, primary_key=True))
    assert not is_soft_delete(plain)
    with pytest.raises(LaunchwrightError) as refused:
        with_deleted(plain)
    assert refused.value.code == "db.softDelete.table"


def test_render_tables_py_writes_the_markers(tmp_path: Path) -> None:
    source = render_tables_py(read_snapshot(members_snapshot("club_members")))
    assert "sa.Column('email', sa.Text(), nullable=False, info={'personal': 'hash'})," in source
    assert "    info={'soft_delete': True}," in source
    out = tmp_path / "tables.py"
    out.write_text(source, encoding="utf-8")
    spec = importlib.util.spec_from_file_location("soft_delete_tables", out)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    members = module.club_members
    assert isinstance(members, sa.Table)
    assert is_soft_delete(members)
    assert personal_columns(members) == personal_columns(_members())


def test_scoped_hides_deleted_rows_until_with_deleted() -> None:
    members = _members()
    q = scoped(AsyncSession(), members, TENANT)
    assert "deleted_at IS NULL" in str(q.where().compile())
    assert "deleted_at" not in str(q.with_deleted().where().compile())


async def test_erase_rows_refuses_a_call_without_a_filter() -> None:
    with pytest.raises(LaunchwrightError) as refused:
        await erase_rows(AsyncSession(), _members())
    assert refused.value.code == "db.erase.filter"
