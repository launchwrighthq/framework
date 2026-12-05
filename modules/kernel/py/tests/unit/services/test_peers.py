import sys
from collections.abc import Iterator
from pathlib import Path

import pytest
from launchwright.kernel import LaunchwrightError, optional_import

PEER = "lw_kernel_test_peer"


@pytest.fixture
def peer_root(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[Path]:
    """A folder on ``sys.path`` for peer packages. Teardown drops the imported peer modules."""
    monkeypatch.syspath_prepend(str(tmp_path))
    yield tmp_path
    for name in [n for n in sys.modules if n == PEER or n.startswith(f"{PEER}.")]:
        del sys.modules[name]


def _write_peer(root: Path, init: str, files: dict[str, str] | None = None) -> None:
    package = root / PEER
    package.mkdir()
    (package / "__init__.py").write_text(init)
    for name, text in (files or {}).items():
        (package / name).write_text(text)


def test_optional_import_returns_none_when_the_peer_is_missing(peer_root: Path) -> None:
    assert optional_import(PEER) is None


def test_optional_import_returns_none_when_the_parent_package_is_missing(peer_root: Path) -> None:
    assert optional_import(f"{PEER}.store") is None


def test_optional_import_returns_an_installed_peer(peer_root: Path) -> None:
    _write_peer(peer_root, "VALUE = 7\n")
    module = optional_import(PEER)
    assert module is not None
    assert module.VALUE == 7


def test_optional_import_loads_a_module_of_an_installed_peer(peer_root: Path) -> None:
    _write_peer(peer_root, "", {"store.py": "NAME = 'store'\n"})
    module = optional_import(PEER, f"{PEER}.store")
    assert module is not None
    assert module.NAME == "store"


def test_optional_import_returns_none_for_a_module_of_a_missing_peer(peer_root: Path) -> None:
    assert optional_import(PEER, f"{PEER}.store") is None


def test_optional_import_raises_when_a_dependency_of_the_peer_is_missing(peer_root: Path) -> None:
    _write_peer(peer_root, "import lw_kernel_test_absent_dependency\n")
    with pytest.raises(LaunchwrightError) as info:
        optional_import(PEER)
    assert info.value.code == "kernel.peer.load"
    assert info.value.context["missing"] == "lw_kernel_test_absent_dependency"
    assert isinstance(info.value.__cause__, ModuleNotFoundError)


def test_optional_import_raises_when_a_module_inside_the_peer_is_missing(peer_root: Path) -> None:
    _write_peer(peer_root, "")
    with pytest.raises(LaunchwrightError) as info:
        optional_import(PEER, f"{PEER}.absent")
    assert info.value.code == "kernel.peer.load"
    assert info.value.context == {
        "name": PEER,
        "module": f"{PEER}.absent",
        "missing": f"{PEER}.absent",
    }
