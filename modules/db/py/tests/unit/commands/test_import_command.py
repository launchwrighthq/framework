import json
from pathlib import Path

import pytest
from launchwright.db.commands.import_command import load_metadata, main
from launchwright.kernel import LaunchwrightError

MODELS = """
import sqlalchemy as sa
from sqlalchemy.orm import DeclarativeBase


class Base(DeclarativeBase):
    pass


notes = sa.Table("notes", Base.metadata, sa.Column("id", sa.Integer, primary_key=True))
title = "notes"
"""


@pytest.fixture
def models(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> str:
    """A module ``lw_import_models`` with a declarative base, importable for this test."""
    (tmp_path / "lw_import_models.py").write_text(MODELS)
    monkeypatch.syspath_prepend(str(tmp_path))
    return "lw_import_models"


def test_prints_the_described_metadata_as_json(
    models: str, capsys: pytest.CaptureFixture[str]
) -> None:
    assert main([f"{models}:Base.metadata"]) == 0
    printed = json.loads(capsys.readouterr().out)
    assert [t["name"] for t in printed["tables"]] == ["notes"]
    assert printed["unsupported"] == []


def test_accepts_a_declarative_base_as_the_target(models: str) -> None:
    assert sorted(load_metadata(f"{models}:Base").tables) == ["notes"]


@pytest.mark.parametrize(
    "target",
    ["lw_import_models", "lw_import_models:Missing", "lw_import_models:title", "no_such_pkg:x"],
)
def test_refuses_a_target_that_names_no_metadata(models: str, target: str) -> None:
    with pytest.raises(LaunchwrightError) as caught:
        load_metadata(target)
    assert caught.value.code == "db.import.target"
    assert caught.value.context == {"target": target}


def test_exits_with_two_and_the_error_code_on_a_bad_target(
    models: str, capsys: pytest.CaptureFixture[str]
) -> None:
    assert main([f"{models}:Missing"]) == 2
    captured = capsys.readouterr()
    assert captured.out == ""
    assert captured.err.startswith("db.import.target: ")
