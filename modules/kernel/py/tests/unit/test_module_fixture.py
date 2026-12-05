from pathlib import Path

import pytest
from launchwright.kernel import LaunchwrightError, module_fixture


def make_package(src: Path, package: str) -> Path:
    """Writes the empty package ``package`` under ``src`` and returns its folder."""
    folder = src.joinpath(*package.split("."))
    folder.mkdir(parents=True)
    (folder / "__init__.py").write_text("", encoding="utf-8")
    return folder


def put(path: Path) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("{}\n", encoding="utf-8")
    return path


def test_reads_the_fixture_that_the_wheel_carries(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    folder = make_package(tmp_path / "site-packages", "fx_wheel.demo")
    expected = put(folder / "fixtures" / "contract" / "store.cases.json")
    monkeypatch.syspath_prepend(str(tmp_path / "site-packages"))
    assert module_fixture("fx_wheel.demo", "contract/store.cases.json") == expected


def test_reads_the_module_fixture_in_the_framework_repo(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    module = tmp_path / "modules" / "demo"
    make_package(module / "py" / "src", "fx_repo.demo")
    expected = put(module / "fixtures" / "geo" / "centroids.json")
    monkeypatch.syspath_prepend(str(module / "py" / "src"))
    assert module_fixture("fx_repo.demo", "geo/centroids.json") == expected


def test_names_the_wheel_path_when_no_layout_holds_the_fixture(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    folder = make_package(tmp_path / "site-packages", "fx_none.demo")
    monkeypatch.syspath_prepend(str(tmp_path / "site-packages"))
    expected = folder / "fixtures" / "contract" / "missing.cases.json"
    assert module_fixture("fx_none.demo", "contract/missing.cases.json") == expected


def test_refuses_a_package_that_is_not_installed() -> None:
    with pytest.raises(LaunchwrightError) as caught:
        module_fixture("fx_absent_package", "contract/store.cases.json")
    assert caught.value.code == "kernel.fixture.package"
