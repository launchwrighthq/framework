from pathlib import Path

import pytest
from launchwright.env import AppTarget, load_env_registry, module_env_file, slice_process
from launchwright.env.services.registry import EnvRegistry

PROJECT = """
[keys.DATABASE_URL]
type = "url"
secret = true
block = "Database"
apps = ["api"]
summary = "Postgres URL"

[keys.LOGIN_PEPPER]
type = "string"
secret = true
block = "Auth"
summary = "Pepper of the auth module"

[keys.WORKER_LIMIT]
type = "int"
secret = false
block = "Worker"
apps = ["reports.worker"]
summary = "Jobs per worker"

[keys.ADMIN_BANNER]
type = "string"
secret = false
block = "Admin"
apps = ["admin"]
summary = "Banner of the admin app"

[keys.SITE_NAME]
type = "string"
secret = false
block = "Site"
summary = "Name of the product"

[families."RABBIT_<LANE>_URL"]
type = "url"
secret = true
block = "Queue"
summary = "Broker URL of one lane"
"""

VALUES = {
    "DATABASE_URL": "postgres://u@127.0.0.1/app",
    "LOGIN_PEPPER": "pepper-test",
    "WORKER_LIMIT": "4",
    "ADMIN_BANNER": "hello",
    "SITE_NAME": "demo",
    "RABBIT_TASK_URL": "amqp://127.0.0.1",
}

OWNED = {
    "db": frozenset({"DATABASE_URL"}),
    "auth": frozenset({"LOGIN_PEPPER"}),
    "queue": frozenset({"RABBIT_<LANE>_URL"}),
}
PROJECT_MODULES = frozenset({"db", "auth", "queue"})


@pytest.fixture
def registry(tmp_path: Path) -> EnvRegistry:
    (tmp_path / "env.toml").write_text(PROJECT, encoding="utf-8")
    return load_env_registry([tmp_path / "env.toml"])


def target(app: str, process: str, modules: tuple[str, ...]) -> AppTarget:
    return AppTarget(app, process, modules, PROJECT_MODULES)


def test_gives_a_worker_the_keys_of_its_modules_and_its_process(registry: EnvRegistry) -> None:
    worker = target("reports", "worker", ("db", "queue"))
    assert slice_process(registry, worker, VALUES, OWNED) == {
        "DATABASE_URL": VALUES["DATABASE_URL"],
        "WORKER_LIMIT": VALUES["WORKER_LIMIT"],
        "RABBIT_TASK_URL": VALUES["RABBIT_TASK_URL"],
    }


def test_leaves_out_a_key_that_only_another_app_module_declares(registry: EnvRegistry) -> None:
    control = target("reports", "control", ("queue",))
    assert slice_process(registry, control, VALUES, OWNED) == {
        "RABBIT_TASK_URL": VALUES["RABBIT_TASK_URL"],
    }


def test_gives_a_key_to_the_app_that_its_apps_list_names(registry: EnvRegistry) -> None:
    admin = target("admin", "admin", ("auth",))
    assert slice_process(registry, admin, VALUES, OWNED) == {
        "LOGIN_PEPPER": VALUES["LOGIN_PEPPER"],
        "ADMIN_BANNER": VALUES["ADMIN_BANNER"],
    }


def test_leaves_out_a_key_that_no_module_declares_and_no_apps_list_names(
    registry: EnvRegistry,
) -> None:
    for app, process, modules in [
        ("reports", "worker", ("db", "queue")),
        ("admin", "admin", ("auth",)),
        ("site", "site", ()),
    ]:
        sliced = slice_process(registry, target(app, process, modules), VALUES, OWNED)
        assert "SITE_NAME" not in sliced


def test_finds_the_env_toml_inside_a_module_package(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    package = tmp_path / "src" / "launchwright" / "lw_slice_probe"
    package.mkdir(parents=True)
    (package / "__init__.py").write_text("", encoding="utf-8")
    (package / "env.toml").write_text(PROJECT, encoding="utf-8")
    monkeypatch.syspath_prepend(str(tmp_path / "src"))
    assert module_env_file("lw-slice-probe") == package / "env.toml"
    assert module_env_file("lw-slice-absent") is None
