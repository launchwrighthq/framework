"""Fixtures of the gpu-image tests."""

from pathlib import Path

import pytest

from .support.project import write_pool, write_project, write_script_family


@pytest.fixture
def project(tmp_path: Path) -> Path:
    return write_project(tmp_path / "project")


@pytest.fixture
def script_project(project: Path) -> Path:
    return write_script_family(project)


@pytest.fixture
def pool_project(project: Path) -> Path:
    return write_pool(project)
