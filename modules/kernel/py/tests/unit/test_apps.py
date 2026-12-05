import json
from pathlib import Path
from typing import Any

import pytest
from launchwright.kernel import LaunchwrightError, load_apps, select_app

APPS: dict[str, Any] = {
    "apps": {
        "admin": {
            "runtime": "python",
            "path": "apps/admin",
            "modules": ["auth", "audit"],
            "processes": {"serve": {"command": "acme-admin serve", "port": True}},
        },
        "reports": {
            "runtime": "python",
            "path": "apps/reports",
            "modules": ["queue"],
            "processes": {
                "worker": {"command": "acme-worker", "lanes": ["task", "task-api"], "count": 3}
            },
        },
        "console": {"runtime": "web", "path": "apps/console", "servedBy": "api"},
    }
}


def write_apps(root: Path, content: str) -> None:
    (root / "contracts").mkdir()
    (root / "contracts" / "apps.json").write_text(content, encoding="utf-8")


def test_reads_each_app_with_its_processes(tmp_path: Path) -> None:
    write_apps(tmp_path, json.dumps(APPS))
    apps = load_apps(tmp_path)
    assert sorted(apps) == ["admin", "console", "reports"]
    worker = apps["reports"].processes["worker"]
    assert (worker.name, worker.command, worker.port, worker.lanes) == (
        "worker",
        "acme-worker",
        False,
        ("task", "task-api"),
    )
    assert apps["admin"].processes["serve"].port is True
    assert (worker.count, apps["admin"].processes["serve"].count) == (3, 1)
    assert apps["admin"].modules == ("auth", "audit")
    assert apps["console"].processes == {}


def test_raises_missing_when_the_file_is_absent(tmp_path: Path) -> None:
    with pytest.raises(LaunchwrightError) as info:
        load_apps(tmp_path)
    assert info.value.code == "kernel.apps.missing"
    assert isinstance(info.value.__cause__, FileNotFoundError)


def test_raises_invalid_on_a_bad_runtime(tmp_path: Path) -> None:
    write_apps(tmp_path, json.dumps({"apps": {"api": {"runtime": "ruby", "path": "apps/api"}}}))
    with pytest.raises(LaunchwrightError) as info:
        load_apps(tmp_path)
    assert info.value.code == "kernel.apps.invalid"


def test_raises_invalid_on_broken_json(tmp_path: Path) -> None:
    write_apps(tmp_path, "{")
    with pytest.raises(LaunchwrightError) as info:
        load_apps(tmp_path)
    assert info.value.code == "kernel.apps.invalid"


def test_selects_an_app_and_its_process(tmp_path: Path) -> None:
    write_apps(tmp_path, json.dumps(APPS))
    apps = load_apps(tmp_path)
    app, process = select_app(apps, "reports.worker")
    assert app.name == "reports"
    assert process is not None
    assert process.name == "worker"
    assert select_app(apps, "admin") == (apps["admin"], None)


@pytest.mark.parametrize("name", ["billing", "reports.control"])
def test_refuses_an_unknown_app_or_process(tmp_path: Path, name: str) -> None:
    write_apps(tmp_path, json.dumps(APPS))
    with pytest.raises(LaunchwrightError) as info:
        select_app(load_apps(tmp_path), name)
    assert info.value.code == "kernel.apps.unknown"


def test_gives_a_process_the_modules_it_lists(tmp_path: Path) -> None:
    apps = json.loads(json.dumps(APPS))
    apps["apps"]["admin"]["processes"]["audit"] = {"command": "acme-audit", "modules": ["audit"]}
    write_apps(tmp_path, json.dumps(apps))
    admin = load_apps(tmp_path)["admin"]
    assert admin.modules_of(admin.processes["audit"]) == ("audit",)
    assert admin.modules_of(admin.processes["serve"]) == ("auth", "audit")
    assert admin.modules_of(None) == ("auth", "audit")


def test_refuses_a_process_module_that_the_app_does_not_list(tmp_path: Path) -> None:
    apps = json.loads(json.dumps(APPS))
    apps["apps"]["admin"]["processes"]["serve"]["modules"] = ["auth", "queue"]
    write_apps(tmp_path, json.dumps(apps))
    with pytest.raises(LaunchwrightError) as info:
        load_apps(tmp_path)
    assert info.value.code == "kernel.apps.invalid"
    assert "apps.admin.processes.serve.modules names queue" in info.value.message
