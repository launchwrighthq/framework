import json
from pathlib import Path

import pytest
from launchwright.env import EnvRef, LoadedSettings, load_settings
from launchwright.kernel import LaunchwrightError
from pydantic import BaseModel, Field
from pydantic_settings import BaseSettings, PydanticBaseSettingsSource

APPS = {
    "apps": {
        "admin": {"runtime": "python", "path": "apps/admin", "modules": ["auth"]},
        "reports": {
            "runtime": "python",
            "path": "apps/reports",
            "modules": ["db", "queue"],
            "processes": {
                "worker": {"command": "acme-worker"},
                "control": {"command": "acme-ctl"},
                "relay": {"command": "acme-relay", "modules": ["queue"]},
            },
        },
    }
}

DB_KEYS = """[keys.DATABASE_URL]
type = "url"
secret = true
required = true
block = "Database"
apps = ["api", "ai"]
summary = "Postgres URL"
"""

AUTH_KEYS = """[keys.LOGIN_PEPPER]
type = "string"
secret = true
block = "Auth"
apps = ["api"]
summary = "Pepper of the auth module"
"""

PROJECT_KEYS = """
[keys.WORKER_LIMIT]
type = "int"
secret = false
block = "Worker"
default = "2"
apps = ["reports.worker"]
summary = "Jobs per worker"

[keys.SITE_NAME]
type = "string"
secret = false
block = "Site"
apps = ["reports"]
summary = "Name of the product"

[environments.local]
SITE_NAME = "from env.toml"
DATABASE_URL = "postgres://u@127.0.0.1/toml"

[environments.staging]
DATABASE_URL = "postgres://u@127.0.0.1/staging"
"""

SECTIONS = {
    "db": {"url": EnvRef("DATABASE_URL"), "pool_size": 3},
    "auth": {"pepper": EnvRef("LOGIN_PEPPER")},
    "queue": {"default": "postgres"},
}


class Product(BaseModel):
    site_name: str
    worker_limit: int = 1
    banner: str = Field(default="none", alias="ADMIN_BANNER")


@pytest.fixture
def root(tmp_path: Path) -> Path:
    (tmp_path / "contracts").mkdir()
    (tmp_path / "contracts" / "apps.json").write_text(json.dumps(APPS), encoding="utf-8")
    (tmp_path / "env.toml").write_text(DB_KEYS + AUTH_KEYS + PROJECT_KEYS, encoding="utf-8")
    (tmp_path / "db.env.toml").write_text(DB_KEYS, encoding="utf-8")
    (tmp_path / "auth.env.toml").write_text(AUTH_KEYS, encoding="utf-8")
    (tmp_path / ".env.local").write_text(
        "DATABASE_URL=postgres://u@127.0.0.1/file\nLOGIN_PEPPER=pepper-test\n", encoding="utf-8"
    )
    return tmp_path


def module_files(root: Path) -> dict[str, Path]:
    return {"db": root / "db.env.toml", "auth": root / "auth.env.toml"}


def test_fills_the_sections_of_the_worker_from_its_slice(root: Path) -> None:
    loaded = load_settings(
        "reports.worker",
        sections=SECTIONS,
        product=Product,
        root=root,
        environ={},
        module_files=module_files(root),
    )
    assert dict(loaded.settings) == {
        "db": {"url": "postgres://u@127.0.0.1/file", "pool_size": 3},
        "queue": {"default": "postgres"},
    }
    assert loaded.values == {
        "DATABASE_URL": "postgres://u@127.0.0.1/file",
        "WORKER_LIMIT": "2",
        "SITE_NAME": "from env.toml",
    }
    assert loaded.product == Product(site_name="from env.toml", worker_limit=2)
    assert (loaded.app, loaded.process, loaded.environment) == ("reports", "worker", "local")


def test_leaves_out_the_keys_that_only_another_app_declares(root: Path) -> None:
    loaded = load_settings(
        "reports.control", root=root, environ={}, module_files=module_files(root)
    )
    assert "LOGIN_PEPPER" not in loaded.values
    assert "WORKER_LIMIT" not in loaded.values


def test_reads_the_env_file_that_the_selector_names(root: Path) -> None:
    (root / ".env.staging").write_text("LOGIN_PEPPER=pepper-test\n", encoding="utf-8")
    loaded = load_settings(
        "reports.worker",
        sections={"env": {"selector": "APP_ENV"}},
        root=root,
        environ={"APP_ENV": "staging", "LW_ENV": "local"},
        module_files=module_files(root),
    )
    assert (loaded.environment, loaded.env_file) == ("staging", ".env.staging")
    assert loaded.values["DATABASE_URL"] == "postgres://u@127.0.0.1/staging"
    assert loaded.settings.env_file == ".env.staging"


def test_lets_the_process_environment_win_over_the_env_file(root: Path) -> None:
    loaded = load_settings(
        "reports.worker",
        root=root,
        environ={"DATABASE_URL": "postgres://u@127.0.0.1/process", "UNDECLARED": "x"},
        module_files=module_files(root),
    )
    assert loaded.values["DATABASE_URL"] == "postgres://u@127.0.0.1/process"
    assert "UNDECLARED" not in loaded.values


FORWARD_KEY = """[keys.LW_HTTP_FORWARD_KEY]
type = "string"
secret = true
block = "Forward"
apps = ["api", "admin"]
summary = "Forward signing key"
"""

FORWARD_SECTIONS = {"http": {"forward": {"key": EnvRef("LW_HTTP_FORWARD_KEY"), "targets": {}}}}


def test_reads_an_optional_key_outside_the_slice_as_no_value(root: Path) -> None:
    (root / "env.toml").write_text(DB_KEYS + PROJECT_KEYS + FORWARD_KEY, encoding="utf-8")
    loaded = load_settings(
        "reports.worker",
        sections=FORWARD_SECTIONS,
        root=root,
        environ={"LW_HTTP_FORWARD_KEY": "k" * 32},
        module_files=module_files(root),
    )
    assert dict(loaded.settings)["http"] == {"forward": {"targets": {}}}
    assert "LW_HTTP_FORWARD_KEY" not in loaded.values


SIGNING_KEY = """[keys.BROKER_SIGNING_KEY]
type = "string"
secret = true
block = "Broker"
apps = ["reports"]
summary = "Signing key of the broker replies"
"""

SIGNING_SECTIONS = {"queue": {"signing_key": EnvRef("BROKER_SIGNING_KEY"), "default": "postgres"}}


def test_leaves_out_the_field_of_an_optional_key_with_an_empty_value(root: Path) -> None:
    (root / "env.toml").write_text(DB_KEYS + PROJECT_KEYS + SIGNING_KEY, encoding="utf-8")
    loaded = load_settings(
        "reports.worker",
        sections=SIGNING_SECTIONS,
        root=root,
        environ={"BROKER_SIGNING_KEY": ""},
        module_files=module_files(root),
    )
    assert dict(loaded.settings)["queue"] == {"default": "postgres"}


def test_fills_the_field_of_an_optional_key_with_a_value(root: Path) -> None:
    (root / "env.toml").write_text(DB_KEYS + PROJECT_KEYS + SIGNING_KEY, encoding="utf-8")
    loaded = load_settings(
        "reports.worker",
        sections=SIGNING_SECTIONS,
        root=root,
        environ={"BROKER_SIGNING_KEY": "k" * 32},
        module_files=module_files(root),
    )
    assert dict(loaded.settings)["queue"] == {"signing_key": "k" * 32, "default": "postgres"}


def test_refuses_a_required_key_with_an_empty_value(root: Path) -> None:
    required = SIGNING_KEY.replace("secret = true\n", "secret = true\nrequired = true\n")
    (root / "env.toml").write_text(DB_KEYS + PROJECT_KEYS + required, encoding="utf-8")
    with pytest.raises(LaunchwrightError) as caught:
        load_settings(
            "reports.worker",
            sections=SIGNING_SECTIONS,
            root=root,
            environ={"BROKER_SIGNING_KEY": ""},
            module_files=module_files(root),
        )
    assert caught.value.code == "env.settings.missing"
    assert caught.value.context == {"keys": ["BROKER_SIGNING_KEY"], "env_file": ".env.local"}


def test_refuses_a_required_key_outside_the_slice(root: Path) -> None:
    required = FORWARD_KEY.replace("secret = true\n", "secret = true\nrequired = true\n")
    (root / "env.toml").write_text(DB_KEYS + PROJECT_KEYS + required, encoding="utf-8")
    with pytest.raises(LaunchwrightError) as caught:
        load_settings(
            "reports.worker",
            sections=FORWARD_SECTIONS,
            root=root,
            environ={},
            module_files=module_files(root),
        )
    assert caught.value.code == "env.settings.not_in_slice"
    assert caught.value.context == {"setting": "http.forward.key", "key": "LW_HTTP_FORWARD_KEY"}


def test_refuses_an_undeclared_key_outside_the_slice(root: Path) -> None:
    with pytest.raises(LaunchwrightError) as caught:
        load_settings(
            "reports.worker",
            sections={"queue": {"secret": EnvRef("UNDECLARED_SECRET")}},
            root=root,
            environ={"UNDECLARED_SECRET": "x"},
            module_files=module_files(root),
        )
    assert caught.value.code == "env.settings.not_in_slice"
    assert caught.value.context == {"setting": "queue.secret", "key": "UNDECLARED_SECRET"}


TOOL_KEY = """[keys.ASSETS_TOKEN]
type = "string"
secret = true
block = "Assets"
scope = "tool"
apps = ["reports"]
summary = "Token of the asset store"
"""

TOOL_SECTIONS = {"queue": {"token": EnvRef("ASSETS_TOKEN"), "default": "postgres"}}


def test_keeps_a_tool_key_out_of_the_values_and_the_sections(root: Path) -> None:
    (root / "env.toml").write_text(DB_KEYS + PROJECT_KEYS + TOOL_KEY, encoding="utf-8")
    loaded = load_settings(
        "reports.worker",
        sections=TOOL_SECTIONS,
        root=root,
        environ={"ASSETS_TOKEN": "t"},
        module_files=module_files(root),
    )
    assert "ASSETS_TOKEN" not in loaded.values
    assert dict(loaded.settings)["queue"] == {"default": "postgres"}


def test_refuses_a_required_tool_key_in_a_section(root: Path) -> None:
    required = TOOL_KEY.replace("secret = true\n", "secret = true\nrequired = true\n")
    (root / "env.toml").write_text(DB_KEYS + PROJECT_KEYS + required, encoding="utf-8")
    with pytest.raises(LaunchwrightError) as caught:
        load_settings(
            "reports.worker",
            sections=TOOL_SECTIONS,
            root=root,
            environ={"ASSETS_TOKEN": "t"},
            module_files=module_files(root),
        )
    assert caught.value.code == "env.settings.not_in_slice"
    assert caught.value.context == {"setting": "queue.token", "key": "ASSETS_TOKEN"}


def test_names_a_required_key_without_a_value_and_no_value(root: Path) -> None:
    (root / ".env.local").write_text("LOGIN_PEPPER=pepper-test\n", encoding="utf-8")
    (root / "env.toml").write_text(DB_KEYS + AUTH_KEYS, encoding="utf-8")
    with pytest.raises(LaunchwrightError) as caught:
        load_settings("reports", root=root, environ={}, module_files=module_files(root))
    assert caught.value.code == "env.settings.missing"
    assert caught.value.context == {"keys": ["DATABASE_URL"], "env_file": ".env.local"}
    assert "pepper-test" not in caught.value.message


EXAMPLE_KEY = """[keys.WORKER_QUEUE]
type = "string"
secret = false
block = "Worker"
example = "reports-high"
apps = ["reports.worker"]
summary = "Queue that the worker reads"
"""


def test_leaves_a_key_with_only_an_example_unset(root: Path) -> None:
    (root / "env.toml").write_text(DB_KEYS + AUTH_KEYS + EXAMPLE_KEY + PROJECT_KEYS, "utf-8")
    loaded = load_settings(
        "reports.worker", root=root, environ={}, module_files=module_files(root)
    )
    assert "WORKER_QUEUE" not in loaded.values
    assert loaded.values["WORKER_LIMIT"] == "2"


def test_refuses_a_required_key_that_has_only_an_example(root: Path) -> None:
    required = EXAMPLE_KEY.replace("secret = false\n", "secret = false\nrequired = true\n")
    (root / "env.toml").write_text(DB_KEYS + AUTH_KEYS + required + PROJECT_KEYS, "utf-8")
    with pytest.raises(LaunchwrightError) as caught:
        load_settings("reports.worker", root=root, environ={}, module_files=module_files(root))
    assert caught.value.code == "env.settings.missing"
    assert caught.value.context == {"keys": ["WORKER_QUEUE"], "env_file": ".env.local"}


PRODUCTION_KEY = EXAMPLE_KEY.replace(
    'example = "reports-high"\n', 'required = true\nenvironments = ["production"]\n'
)


def load_in(root: Path, environment: str) -> LoadedSettings:
    (root / "env.toml").write_text(DB_KEYS + AUTH_KEYS + PRODUCTION_KEY + PROJECT_KEYS, "utf-8")
    url = "postgres://u@127.0.0.1/runtime"
    return load_settings(
        "reports.worker",
        root=root,
        environ={"LW_ENV": environment, "LW_ENV_FILE": "none", "DATABASE_URL": url},
        module_files=module_files(root),
    )


def test_boots_without_a_required_key_that_its_environments_leave_out(root: Path) -> None:
    loaded = load_in(root, "staging")
    assert "WORKER_QUEUE" not in loaded.values


def test_refuses_a_required_key_without_a_value_in_its_own_environment(root: Path) -> None:
    with pytest.raises(LaunchwrightError) as caught:
        load_in(root, "production")
    assert caught.value.code == "env.settings.missing"
    assert caught.value.context["keys"] == ["WORKER_QUEUE"]


def test_reports_an_invalid_product_field_without_its_value(root: Path) -> None:
    with pytest.raises(LaunchwrightError) as caught:
        load_settings(
            "reports.worker",
            product=Product,
            root=root,
            environ={"WORKER_LIMIT": "many"},
            module_files=module_files(root),
        )
    assert caught.value.code == "env.settings.invalid"
    assert caught.value.context["errors"] == [
        {
            "key": "Product.worker_limit",
            "msg": "Input should be a valid integer, unable to parse string as an integer",
        }
    ]
    assert "many" not in caught.value.message


def test_refuses_a_named_environment_without_its_env_file(root: Path) -> None:
    environment = "production"
    with pytest.raises(LaunchwrightError) as caught:
        load_settings(
            "reports.worker",
            sections={"env": {"selector": "APP_ENV"}},
            root=root,
            environ={"APP_ENV": environment},
            module_files=module_files(root),
        )
    assert caught.value.code == "env.file.missing"
    assert caught.value.context == {"file": str(root / f".env.{environment}")}


def test_loads_a_named_environment_from_the_process_environment_alone(root: Path) -> None:
    url = "postgres://u@127.0.0.1/runtime"
    loaded = load_settings(
        "reports.worker",
        root=root,
        environ={"LW_ENV": "production", "LW_ENV_FILE": "none", "DATABASE_URL": url},
        module_files=module_files(root),
    )
    assert loaded.environment == "production"
    assert loaded.values["DATABASE_URL"] == url


def test_skips_an_env_file_that_exists_when_the_file_is_none(root: Path) -> None:
    loaded = load_settings(
        "reports.worker",
        root=root,
        environ={"LW_ENV_FILE": "none"},
        module_files=module_files(root),
    )
    assert loaded.values["DATABASE_URL"] == "postgres://u@127.0.0.1/toml"


def test_loads_the_local_environment_without_an_env_file(root: Path) -> None:
    (root / ".env.local").unlink()
    loaded = load_settings(
        "reports.worker", root=root, environ={}, module_files=module_files(root)
    )
    assert loaded.values["DATABASE_URL"] == "postgres://u@127.0.0.1/toml"


class LeakingProduct(BaseSettings):
    site_name: str
    admin_banner: str = "none"


class SliceOnlyProduct(LeakingProduct):
    @classmethod
    def settings_customise_sources(
        cls,
        settings_cls: type[BaseSettings],
        init_settings: PydanticBaseSettingsSource,
        env_settings: PydanticBaseSettingsSource,
        dotenv_settings: PydanticBaseSettingsSource,
        file_secret_settings: PydanticBaseSettingsSource,
    ) -> tuple[PydanticBaseSettingsSource, ...]:
        return (init_settings,)


def test_refuses_a_settings_model_that_reads_the_process_environment(root: Path) -> None:
    with pytest.raises(LaunchwrightError) as caught:
        load_settings(
            "reports.worker",
            product=LeakingProduct,
            root=root,
            environ={},
            module_files=module_files(root),
        )
    assert caught.value.code == "env.product.sources"
    assert "(init_settings,)" in caught.value.message


def test_keeps_a_key_outside_the_slice_out_of_an_init_only_model(
    root: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("ADMIN_BANNER", "from the process")
    loaded = load_settings(
        "reports.worker",
        product=SliceOnlyProduct,
        root=root,
        environ={},
        module_files=module_files(root),
    )
    assert loaded.product.site_name == "from env.toml"
    assert loaded.product.admin_banner == "none"


def test_refuses_an_app_module_whose_package_is_not_installed(root: Path) -> None:
    apps = {"apps": {"site": {"runtime": "python", "path": "apps/site", "modules": ["lw-absent"]}}}
    (root / "contracts" / "apps.json").write_text(json.dumps(apps), encoding="utf-8")
    with pytest.raises(LaunchwrightError) as caught:
        load_settings("site", root=root, environ={})
    assert caught.value.code == "env.module.missing"
    assert caught.value.context == {"app": "site", "module": "lw-absent"}


def test_reads_the_sections_of_apps_json_when_the_caller_passes_none(root: Path) -> None:
    contract = {
        **APPS,
        "sections": {"db": {"url": {"$env": "DATABASE_URL"}, "pool_size": 3}, "auth": {"x": 1}},
    }
    (root / "contracts" / "apps.json").write_text(json.dumps(contract), encoding="utf-8")
    loaded = load_settings(
        "reports.worker", root=root, environ={}, module_files=module_files(root)
    )
    assert dict(loaded.settings) == {"db": {"url": "postgres://u@127.0.0.1/file", "pool_size": 3}}


def test_slices_a_process_by_the_modules_it_lists(root: Path) -> None:
    loaded = load_settings(
        "reports.relay",
        sections=SECTIONS,
        root=root,
        environ={},
        module_files=module_files(root),
    )
    assert "DATABASE_URL" not in loaded.values
    assert dict(loaded.settings) == {"queue": {"default": "postgres"}}


OVERLAY_CONTRACT = {
    **APPS,
    "sections": {"env": {"selector": "APP_ENV"}, "queue": {"default": "postgres", "retries": 2}},
    "environments": {
        "staging": {
            "queue": {"default": "redis", "drivers": {"redis": {"url": {"$env": "DATABASE_URL"}}}}
        }
    },
}


@pytest.fixture
def overlay_root(root: Path) -> Path:
    (root / "contracts" / "apps.json").write_text(json.dumps(OVERLAY_CONTRACT), encoding="utf-8")
    (root / ".env.staging").write_text("LOGIN_PEPPER=pepper-test\n", encoding="utf-8")
    return root


def test_merges_the_contract_overlay_of_the_selected_environment(overlay_root: Path) -> None:
    loaded = load_settings(
        "reports.worker",
        root=overlay_root,
        environ={"APP_ENV": "staging"},
        module_files=module_files(overlay_root),
    )
    assert dict(loaded.settings)["queue"] == {
        "default": "redis",
        "retries": 2,
        "drivers": {"redis": {"url": "postgres://u@127.0.0.1/staging"}},
    }


def test_applies_no_overlay_to_an_environment_that_the_contract_does_not_list(
    overlay_root: Path,
) -> None:
    loaded = load_settings(
        "reports.worker", root=overlay_root, environ={}, module_files=module_files(overlay_root)
    )
    assert dict(loaded.settings)["queue"] == {"default": "postgres", "retries": 2}


def test_applies_no_contract_overlay_to_sections_that_the_caller_passes(
    overlay_root: Path,
) -> None:
    loaded = load_settings(
        "reports.worker",
        sections={"env": {"selector": "APP_ENV"}, "queue": {"default": "postgres"}},
        root=overlay_root,
        environ={"APP_ENV": "staging"},
        module_files=module_files(overlay_root),
    )
    assert dict(loaded.settings)["queue"] == {"default": "postgres"}


def test_merges_the_overlay_that_the_caller_passes_with_its_sections(overlay_root: Path) -> None:
    loaded = load_settings(
        "reports.worker",
        sections={"env": {"selector": "APP_ENV"}, "queue": {"default": "postgres"}},
        environments={"staging": {"queue": {"default": "memory"}}},
        root=overlay_root,
        environ={"APP_ENV": "staging"},
        module_files=module_files(overlay_root),
    )
    assert dict(loaded.settings)["queue"] == {"default": "memory"}
