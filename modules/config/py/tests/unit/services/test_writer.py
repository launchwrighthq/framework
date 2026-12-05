import pytest
from launchwright.config import ConfigChange, ConfigTables, build_set, build_unset
from launchwright.kernel import LaunchwrightError
from launchwright.testing import FakeClock

TABLES = ConfigTables("overrides", "history", "chan")
CHANGE = ConfigChange("quota.daily_exports", "account", "a1", "ops", "cap", "5", TABLES)


def test_build_set_writes_the_audit_row_then_the_row_then_the_notify(clock: FakeClock) -> None:
    audit, upsert, notify = build_set(CHANGE, at=clock.now())
    assert str(audit).startswith('insert into "history"')
    assert str(upsert).startswith('insert into "overrides"')
    assert upsert.compile().params["at"] == clock.now()
    assert notify.compile().params == {"channel": "chan", "key": "quota.daily_exports"}


def test_build_unset_ends_with_the_delete_that_returns_a_row() -> None:
    statements = build_unset(CHANGE)
    assert [str(s).split(" ")[0] for s in statements] == ["insert", "select", "delete"]
    assert str(statements[-1]).endswith("returning 1")


def test_config_tables_refuses_a_name_that_is_not_plain() -> None:
    with pytest.raises(LaunchwrightError) as info:
        ConfigTables(overrides='x"; drop table y')
    assert (info.value.code, info.value.context["key"]) == ("config.table.invalid", "config.table")
