import json
from pathlib import Path

import pytest
from launchwright.env import (
    AppTarget,
    EnvRef,
    contract_environments,
    contract_sections,
    resolve_target,
)
from launchwright.kernel import LaunchwrightError

APPS = {
    "apps": {
        "admin": {"runtime": "python", "path": "apps/admin", "modules": ["auth", "audit"]},
        "reports": {
            "runtime": "python",
            "path": "apps/reports",
            "modules": ["queue", "audit"],
            "processes": {
                "worker": {"command": "acme-worker"},
                "control": {"command": "acme-ctl"},
                "relay": {"command": "acme-relay", "modules": ["queue"]},
            },
        },
    }
}


@pytest.fixture
def root(tmp_path: Path) -> Path:
    (tmp_path / "contracts").mkdir()
    (tmp_path / "contracts" / "apps.json").write_text(json.dumps(APPS), encoding="utf-8")
    return tmp_path


def test_resolves_a_process_with_the_modules_of_its_app(root: Path) -> None:
    assert resolve_target(root, "reports.worker") == AppTarget(
        "reports", "worker", ("queue", "audit"), frozenset({"auth", "audit", "queue"})
    )


def test_names_the_process_after_the_app_for_a_bare_name(root: Path) -> None:
    target = resolve_target(root, "admin")
    assert (target.process, target.names) == ("admin", ("admin", "admin.admin"))


@pytest.mark.parametrize("name", ["billing", "reports.mailer", "Reports", "a.b.c"])
def test_refuses_a_name_that_apps_json_does_not_list(root: Path, name: str) -> None:
    with pytest.raises(LaunchwrightError) as caught:
        resolve_target(root, name)
    assert caught.value.code == "env.apps.unknown"


def test_asks_for_lw_apps_contract_when_apps_json_is_missing(tmp_path: Path) -> None:
    with pytest.raises(LaunchwrightError) as caught:
        resolve_target(tmp_path, "admin")
    assert caught.value.code == "env.apps.missing"
    assert "run lw apps contract" in caught.value.message


def test_gives_a_process_the_modules_it_lists(root: Path) -> None:
    assert resolve_target(root, "reports.relay").modules == ("queue",)


def test_gives_a_bare_app_name_the_modules_of_the_app(tmp_path: Path) -> None:
    jobs = {"modules": ["queue", "db"], "processes": {"jobs": {"modules": ["db"]}}}
    apps = {"apps": {"jobs": jobs}}
    (tmp_path / "contracts").mkdir()
    (tmp_path / "contracts" / "apps.json").write_text(json.dumps(apps), encoding="utf-8")
    assert resolve_target(tmp_path, "jobs").modules == ("queue", "db")
    assert resolve_target(tmp_path, "jobs.jobs").modules == ("db",)


def test_refuses_a_process_module_that_the_app_does_not_list(tmp_path: Path) -> None:
    apps = {"apps": {"jobs": {"modules": ["queue"], "processes": {"w": {"modules": ["db"]}}}}}
    (tmp_path / "contracts").mkdir()
    (tmp_path / "contracts" / "apps.json").write_text(json.dumps(apps), encoding="utf-8")
    with pytest.raises(LaunchwrightError) as caught:
        resolve_target(tmp_path, "jobs.w")
    assert (caught.value.code, caught.value.context["modules"]) == ("env.apps.invalid", ["db"])


def test_reads_the_sections_of_the_contract_with_env_refs(tmp_path: Path) -> None:
    document = {**APPS, "sections": {"db": {"url": {"$env": "DATABASE_URL"}, "pool": [1]}}}
    (tmp_path / "contracts").mkdir()
    (tmp_path / "contracts" / "apps.json").write_text(json.dumps(document), encoding="utf-8")
    assert contract_sections(tmp_path) == {"db": {"url": EnvRef("DATABASE_URL"), "pool": [1]}}


def test_gives_no_sections_for_a_contract_without_them(root: Path) -> None:
    assert contract_sections(root) == {}


def test_reads_the_environment_overlays_with_env_refs(tmp_path: Path) -> None:
    overlay = {"production": {"observe": {"logs": {"url": {"$env": "VICTORIALOGS_URL"}}}}}
    (tmp_path / "contracts").mkdir()
    (tmp_path / "contracts" / "apps.json").write_text(
        json.dumps({**APPS, "environments": overlay}), encoding="utf-8"
    )
    assert contract_environments(tmp_path) == {
        "production": {"observe": {"logs": {"url": EnvRef("VICTORIALOGS_URL")}}}
    }


def test_gives_no_overlays_for_a_contract_without_them(root: Path) -> None:
    assert contract_environments(root) == {}


@pytest.mark.parametrize("environments", [[], {"production": []}, {"production": {"db": 1}}])
def test_refuses_overlays_that_are_not_objects_of_sections(
    tmp_path: Path, environments: object
) -> None:
    (tmp_path / "contracts").mkdir()
    (tmp_path / "contracts" / "apps.json").write_text(
        json.dumps({**APPS, "environments": environments}), encoding="utf-8"
    )
    with pytest.raises(LaunchwrightError) as caught:
        contract_environments(tmp_path)
    assert caught.value.code == "env.apps.invalid"
