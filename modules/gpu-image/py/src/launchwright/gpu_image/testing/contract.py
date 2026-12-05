"""The contract suite of the ``docker`` driver kind. Every docker driver runs it."""

from __future__ import annotations

import tempfile
from collections.abc import Callable
from pathlib import Path

from launchwright.gpu_image.drivers.docker.contract import (
    DOCKER_SPEC_VERSION,
    BuildRequest,
    DockerClient,
    RunSpec,
)
from launchwright.kernel import LaunchwrightError, module_fixture
from launchwright.kernel.testing import ContractCase, define_contract

CASES = module_fixture("launchwright.gpu_image", "contract")

REPO = "registry.invalid/lw/contract"
OTHER = "registry.invalid/lw/other"
LABEL = "lw.case"
REMOTE = "ssh://lw@192.0.2.10"


def _spec(name: str) -> RunSpec:
    return RunSpec(
        image=f"{REPO}:a",
        name=name,
        command="sleep infinity",
        gpus="all",
        labels={LABEL: name},
        env={"LW_CASE_TOKEN": "not-a-secret"},
    )


def _build(driver: DockerClient, *tags: str) -> None:
    with tempfile.TemporaryDirectory() as folder:
        context = Path(folder)
        dockerfile = context / "Dockerfile"
        dockerfile.write_text("FROM scratch\n", encoding="utf-8")
        driver.build(BuildRequest(context, dockerfile, tags, labels={"lw.case": "contract"}))


def _raises(code: str, call: Callable[[], object]) -> None:
    try:
        call()
    except LaunchwrightError as error:
        if error.code != code:
            raise AssertionError(f"expected {code}, got {error.code}") from error
        return
    raise AssertionError(f"expected {code}, got no error")


def build_then_inspect(driver: DockerClient) -> None:
    _build(driver, f"{REPO}:a", f"{REPO}:b")
    first = driver.inspect(f"{REPO}:a")
    second = driver.inspect(f"{REPO}:b")
    assert first is not None and second is not None
    assert first.id == second.id
    assert first.id.startswith("sha256:")
    assert (first.repository, first.tag) == (REPO, "a")
    assert first.size > 0
    assert first.labels.get("lw.case") == "contract"
    assert driver.inspect(f"{REPO}:missing") is None


def build_with_cache(driver: DockerClient) -> None:
    cache = f"type=registry,ref={REPO}:buildcache"
    with tempfile.TemporaryDirectory() as folder:
        context = Path(folder)
        dockerfile = context / "Dockerfile"
        dockerfile.write_text("FROM scratch\n", encoding="utf-8")
        request = BuildRequest(
            context, dockerfile, (f"{REPO}:a",), cache_from=(cache,), cache_to=(cache,)
        )
        driver.build(request)
        assert driver.inspect(f"{REPO}:a") is not None
        broken = BuildRequest(context, dockerfile, (f"{REPO}:b",), cache_to=(f"{cache}\nx",))
        _raises("gpu-image.build.invalid", lambda: driver.build(broken))
        assert driver.inspect(f"{REPO}:b") is None


def tag_and_images(driver: DockerClient) -> None:
    _build(driver, f"{REPO}:a")
    _build(driver, f"{OTHER}:a")
    driver.tag(f"{REPO}:a", f"{REPO}:c")
    rows = driver.images(REPO)
    assert sorted(row.tag for row in rows) == ["a", "c"]
    assert {row.repository for row in rows} == {REPO}
    assert driver.images("registry.invalid/lw/none") == []
    _raises("gpu-image.docker.not_found", lambda: driver.tag(f"{REPO}:missing", f"{REPO}:d"))


def remove(driver: DockerClient) -> None:
    _build(driver, f"{REPO}:a", f"{REPO}:b")
    assert driver.remove(f"{REPO}:a") is True
    assert driver.inspect(f"{REPO}:a") is None
    assert driver.inspect(f"{REPO}:b") is not None
    assert driver.remove(f"{REPO}:a") is False


def push_then_pull(driver: DockerClient) -> None:
    _build(driver, f"{REPO}:a")
    driver.push(f"{REPO}:a")
    assert driver.compressed_size(f"{REPO}:a") > 0
    assert driver.remove(f"{REPO}:a") is True
    driver.pull(f"{REPO}:a")
    assert driver.inspect(f"{REPO}:a") is not None


def missing_remote(driver: DockerClient) -> None:
    _raises("gpu-image.docker.not_found", lambda: driver.pull(f"{REPO}:none"))
    _raises("gpu-image.docker.not_found", lambda: driver.compressed_size(f"{REPO}:none"))
    _raises("gpu-image.docker.not_found", lambda: driver.push(f"{REPO}:none"))


def bad_reference(driver: DockerClient) -> None:
    _raises("gpu-image.ref.invalid", lambda: driver.pull("Not A Ref"))
    _raises("gpu-image.ref.invalid", lambda: driver.pull(REPO))


def disk_free(driver: DockerClient) -> None:
    free = driver.disk_free()
    assert isinstance(free, int)
    assert free >= 0


def files(driver: DockerClient) -> None:
    _build(driver, f"{REPO}:a")
    rows = list(driver.files(f"{REPO}:a"))
    assert rows
    assert all(row.path and not row.path.startswith("/") for row in rows)
    assert all(row.size >= 0 and row.layer for row in rows)
    _raises("gpu-image.docker.not_found", lambda: list(driver.files(f"{REPO}:missing")))


def run_then_ps(driver: DockerClient) -> None:
    container_id = driver.run(_spec("lw-case-a"))
    assert container_id
    rows = driver.ps(LABEL)
    assert [(row.name, row.state) for row in rows] == [("lw-case-a", "running")]
    assert rows[0].id.startswith(container_id[:12])
    assert rows[0].labels.get(LABEL) == "lw-case-a"
    assert driver.ps("lw.none") == []


def rm_once(driver: DockerClient) -> None:
    container_id = driver.run(_spec("lw-case-b"))
    assert driver.rm(container_id) is True
    assert driver.ps(LABEL) == []
    assert driver.rm(container_id) is False


def hosts_apart(driver: DockerClient) -> None:
    driver.run(_spec("lw-case-c"), host=REMOTE)
    assert [row.name for row in driver.ps(LABEL, host=REMOTE)] == ["lw-case-c"]
    assert driver.ps(LABEL) == []


def logs_version_login(driver: DockerClient) -> None:
    container_id = driver.run(_spec("lw-case-d"))
    assert isinstance(driver.logs(container_id, 10), str)
    assert driver.version()
    driver.login("registry.invalid", "bot", "not-a-secret")


DOCKER_CONTRACT = define_contract(
    "docker",
    DOCKER_SPEC_VERSION,
    [
        ContractCase("build gives every tag one image", build_then_inspect),
        ContractCase("build takes cache references and keeps the image local", build_with_cache),
        ContractCase("tag adds a reference and images lists one repository", tag_and_images),
        ContractCase("remove drops one reference", remove),
        ContractCase("push then pull gives the image back", push_then_pull),
        ContractCase("a missing remote image raises not_found", missing_remote),
        ContractCase("a bad reference raises ref.invalid", bad_reference),
        ContractCase("disk_free gives bytes", disk_free),
        ContractCase("files lists the files of each layer", files),
        ContractCase("run starts a container that ps lists by label", run_then_ps),
        ContractCase("rm removes a container once", rm_once),
        ContractCase("each docker host keeps its own containers", hosts_apart),
        ContractCase("logs, version and login answer", logs_version_login),
    ],
    cases_file=CASES / "docker.cases.json",
)
