import json
from collections.abc import Iterator
from pathlib import Path

import pytest
from launchwright.audit import Actor, AuditLog, AuditProvider, AuditSettings, audit_row
from launchwright.db import DbProvider
from launchwright.kernel import (
    BootError,
    SyncContainer,
    SyncRunner,
    make_container,
    make_sync_container,
)
from launchwright.kernel.key_words import set_redact_lists
from launchwright.secrets import REDACTED, SealedBox, SecretsProvider

DB = {"url": "postgresql://u:p@127.0.0.1:1/x"}
TENANT = "0190f0f0-0000-7000-8000-000000000001"


def test_missing_db_provider_fails_boot() -> None:
    with pytest.raises(BootError) as caught:
        make_container([AuditProvider()], {})
    assert caught.value.code == "kernel.provider.missing"
    assert caught.value.module == "audit"


def test_bad_key_fails_boot_and_names_it() -> None:
    with pytest.raises(BootError) as caught:
        make_container(
            [DbProvider(), AuditProvider()],
            {"db": DB, "audit": {"table": ""}},
            env_file=".env.production",
        )
    assert caught.value.key == "audit.table"
    assert ".env.production" in str(caught.value)


async def test_provides_the_audit_log_with_the_table_name() -> None:
    container = make_container(
        [DbProvider(), AuditProvider()],
        {"db": DB, "audit": {"table": "audit_rows", "redact": ["phone"]}},
    )
    log = await container.get(AuditLog)
    assert log.table.name == "audit_rows"
    assert log.redact_keys == ("phone",)
    await container.close()


async def test_passes_allow_and_the_read_limits_of_the_section() -> None:
    container = make_container(
        [DbProvider(), AuditProvider()],
        {"db": DB, "audit": {"allow": ["sort_key"], "maxLimit": 20, "exportMax": 30}},
    )
    log = await container.get(AuditLog)
    assert (log.allow, log.max_limit, log.export_max) == (("sort_key",), 20, 30)
    await container.close()


@pytest.fixture
def project_lists() -> Iterator[None]:
    yield
    set_redact_lists()


@pytest.mark.usefixtures("project_lists")
async def test_records_a_redacted_row_in_a_process_with_secrets_and_no_sealing_key() -> None:
    secrets = {
        "sealed": {"keys": {"k2026": "SEAL_KEY_2026"}, "current": "k2026"},
        "redact": {"words": ["otp"]},
    }
    container = make_container(
        [DbProvider(), SecretsProvider(env={}), AuditProvider()],
        {"db": DB, "secrets": secrets},
    )
    log = await container.get(AuditLog)
    row = audit_row(
        actor=Actor(user_id="u1", tenant_id=TENANT),
        action="a.b",
        before=None,
        after={"otp": "1", "name": "a"},
        tenant_id=TENANT,
        redact_keys=log.redact_keys,
        allow=log.allow,
    )
    assert row["after"] == {"otp": REDACTED, "name": "a"}
    with pytest.raises(BootError) as caught:
        await container.get(SealedBox)
    assert caught.value.code == "secrets.sealed.key"
    await container.close()


def write_apps(root: Path) -> None:
    apps = {
        "apps": {"worker": {"runtime": "python", "path": "apps/worker", "modules": ["db", "audit"]}}
    }
    (root / "contracts").mkdir()
    (root / "contracts" / "apps.json").write_text(json.dumps(apps), encoding="utf-8")


def sync_container(root: Path, audit: dict[str, object]) -> SyncContainer:
    return make_sync_container(
        "worker",
        [DbProvider(), AuditProvider()],
        {"db": DB, "audit": audit, "kernel": {"sync": {"timeoutSeconds": 10}}},
        root=root,
        environ={},
        announce=False,
        runner=SyncRunner(),
    )


def test_resolves_the_settings_and_the_log_at_the_start_of_a_sync_container(
    tmp_path: Path,
) -> None:
    write_apps(tmp_path)
    container = sync_container(tmp_path, {"table": "audit_rows"})
    try:
        assert AuditProvider.eager == (AuditSettings, AuditLog)
        assert container.get(AuditLog).table.name == "audit_rows"
    finally:
        container.close()


def test_fails_at_the_start_of_a_sync_container_on_a_bad_section(tmp_path: Path) -> None:
    write_apps(tmp_path)
    with pytest.raises(BootError) as caught:
        sync_container(tmp_path, {"maxLimit": 0})
    assert caught.value.key == "audit.maxLimit"
