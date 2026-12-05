import os
from pathlib import Path

import pytest
from launchwright.testing.services.guards import config_binaries, guarded_env, service_ports


def test_takes_the_minio_port_from_the_s3_url() -> None:
    port = 59123
    environ = {"LW_TEST_S3_URL": f"http://lw-minio:lw-minio-local@127.0.0.1:{port}"}
    assert service_ports(environ) == frozenset({port})


def test_takes_the_minio_port_from_the_devbox_s3_endpoint_without_keys() -> None:
    port = 59124
    environ = {
        "LW_TEST_S3_ENDPOINT": f"http://127.0.0.1:{port}",
        "LW_TEST_S3_ACCESS_KEY": "fake-access",
        "LW_TEST_S3_SECRET_KEY": "fake-secret",
    }
    assert service_ports(environ) == frozenset({port})


def test_allows_a_relative_mkdir_and_rename_inside_tmp_path(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.chdir(tmp_path)
    os.mkdir("made")
    os.rename("made", "moved")
    assert sorted(p.name for p in tmp_path.iterdir()) == ["moved"]


def test_gives_a_project_root_the_psql_pg_dump_pdftotext_and_ffmpeg_of_testing_binaries() -> None:
    product = ["psql", "pg_dump", "pdftotext", "ffmpeg>=6"]
    names = config_binaries({"LW_TEST_BINARIES": ",".join(product)})
    assert names == frozenset({"psql", "pg_dump", "pdftotext", "ffmpeg"})


def test_keeps_each_set_name_of_pass_env_in_the_worker_env(tmp_path: Path) -> None:
    environ = {
        "PGHOST": "/run/postgresql",
        "AWS_REGION": "eu-west-1",
        "LW_TEST_PASS_ENV": "PGHOST,TOOLS_HOME",
    }
    env = guarded_env(environ, tmp_path, tmp_path / "shims")
    assert env["PGHOST"] == "/run/postgresql"
    assert "TOOLS_HOME" not in env
    assert "AWS_REGION" not in env
