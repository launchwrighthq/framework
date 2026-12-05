import json
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest
from launchwright.db.testing.contract import contract_batch_template, contract_session_class
from launchwright.kernel import LaunchwrightError
from sqlalchemy import orm
from sqlalchemy.ext.horizontal_shard import ShardedSession


def write_project(root: Path, sections: dict[str, Any]) -> Path:
    (root / "launchwright.config.ts").write_text("export default {};\n", encoding="utf-8")
    (root / "contracts").mkdir()
    contract = {"apps": {}, "sections": sections}
    (root / "contracts" / "apps.json").write_text(json.dumps(contract), encoding="utf-8")
    app = root / "apps" / "worker"
    app.mkdir(parents=True)
    return app


def test_reads_the_db_section_of_the_project_above_the_test_root(tmp_path: Path) -> None:
    db = {
        "python": {"sessionClass": "sqlalchemy.ext.horizontal_shard.ShardedSession"},
        "testing": {"batchTemplate": True},
    }
    app = write_project(tmp_path, {"db": db})
    assert contract_session_class(app) is ShardedSession
    assert contract_batch_template(app) is True


def test_gives_the_defaults_without_a_db_section(tmp_path: Path) -> None:
    app = write_project(tmp_path, {"config": {"document": "contracts/config.json"}})
    assert contract_session_class(app) is orm.Session
    assert contract_batch_template(app) is False


def test_gives_the_defaults_without_a_contract(tmp_path: Path) -> None:
    assert contract_session_class(tmp_path) is orm.Session
    assert contract_batch_template(tmp_path) is False


@pytest.mark.parametrize(
    ("db", "read"),
    [
        ({"testing": {"batchTemplate": "often"}}, contract_batch_template),
        ({"python": {"sessionClass": {"$env": "X"}}}, contract_session_class),
        ([], contract_batch_template),
    ],
)
def test_refuses_a_db_section_that_does_not_validate(
    tmp_path: Path, db: object, read: Callable[[Path], object]
) -> None:
    app = write_project(tmp_path, {"db": db})
    with pytest.raises(LaunchwrightError) as info:
        read(app)
    assert info.value.code == "db.testing.contract"


def test_refuses_a_contract_that_is_not_json(tmp_path: Path) -> None:
    (tmp_path / "contracts").mkdir()
    (tmp_path / "contracts" / "apps.json").write_text("{", encoding="utf-8")
    with pytest.raises(LaunchwrightError) as info:
        contract_batch_template(tmp_path)
    assert info.value.code == "db.testing.contract"
