"""A registry pull credential per RunPod pod, on recorded replies."""

from __future__ import annotations

import json

import httpx
import pytest
import respx
from launchwright.gpu.fleet import GpuFleetManager, PullCredential, RunpodGpuProvider
from launchwright.gpu.testing import ENV, IMAGE, LABEL, SHAPE
from launchwright.kernel import LaunchwrightError

from ....support.routes import Recorded

RUNPOD_KEY = "rp-test-not-a-key-0123456789abcdef"
REGISTRY = {"server": "ghcr.io", "username": "bot", "password": "ghp-test-not-a-token"}
AUTH_URL = "https://api.runpod.io/v2/registries"
PODS_URL = "https://api.runpod.io/v2/pods"


class Credentials:
    """A pull credential source that records what it issued and revoked."""

    server = "ghcr.io"

    def __init__(self) -> None:
        self.issued: list[str] = []
        self.revoked: list[str] = []

    def issue(self, label: str) -> PullCredential:
        self.issued.append(label)
        return PullCredential("x-access-token", f"ghs-pod-{len(self.issued)}", self.server)

    def revoke(self, label: str) -> None:
        self.revoked.append(label)


def sent(router: respx.MockRouter, method: str, url: str) -> list[dict[str, object]]:
    calls = router.calls
    return [
        json.loads(c.request.content or b"{}")
        for c in calls
        if c.request.method == method and str(c.request.url) == url
    ]


def test_each_pod_gets_a_login_of_its_own_named_by_its_label(recorded: Recorded) -> None:
    router = recorded("runpod.json")
    source = Credentials()
    driver = RunpodGpuProvider({"apiKey": RUNPOD_KEY, "registry": REGISTRY}, credentials=source)
    driver.create(SHAPE, IMAGE, ENV, None, label=LABEL)
    [login] = sent(router, "POST", AUTH_URL)
    assert login == {"name": LABEL, "username": "x-access-token", "password": "ghs-pod-1"}
    [pod] = sent(router, "POST", PODS_URL)
    assert pod["registry"] == "reg-1"
    assert "ghp-test-not-a-token" not in json.dumps(pod)
    assert source.issued == [LABEL]
    assert driver.supports("pullCredential")


def test_a_public_image_gets_no_credential(recorded: Recorded) -> None:
    router = recorded("runpod.json")
    source = Credentials()
    driver = RunpodGpuProvider({"apiKey": RUNPOD_KEY}, credentials=source)
    driver.create(SHAPE, "docker.io/library/python:3.12", ENV, None, label=LABEL)
    assert source.issued == []
    assert sent(router, "POST", AUTH_URL) == []
    assert "registry" not in sent(router, "POST", PODS_URL)[0]


def test_revoke_deletes_the_login_of_the_label_and_hands_back_the_credential(
    recorded: Recorded,
) -> None:
    router = recorded("runpod.json")
    router.route(method="GET", url=AUTH_URL).mock(
        return_value=httpx.Response(
            200, json={"registries": [{"id": "reg-7", "name": LABEL}, {"id": "reg-old"}]}
        )
    )
    source = Credentials()
    RunpodGpuProvider({"apiKey": RUNPOD_KEY}, credentials=source).revoke_credential(LABEL)
    deletes = [str(c.request.url) for c in router.calls if c.request.method == "DELETE"]
    assert deletes == [f"{AUTH_URL}/reg-7"]
    assert source.revoked == [LABEL]


def test_a_create_that_surely_failed_revokes_at_once(recorded: Recorded) -> None:
    router = recorded("runpod.json")
    router.route(method="POST", url=PODS_URL).mock(
        return_value=httpx.Response(
            400, json={"title": "Bad Request", "status": 400, "detail": "invalid gpu type"}
        )
    )
    source = Credentials()
    driver = RunpodGpuProvider({"apiKey": RUNPOD_KEY}, credentials=source)
    with pytest.raises(LaunchwrightError):
        driver.create(SHAPE, IMAGE, ENV, None, label=LABEL)
    assert source.revoked == [LABEL]


def test_an_uncertain_create_keeps_the_credential(recorded: Recorded) -> None:
    router = recorded("runpod.json")
    router.route(method="POST", url=PODS_URL).mock(
        return_value=httpx.Response(201, json={"status": "PROVISIONING"})
    )
    source = Credentials()
    driver = RunpodGpuProvider({"apiKey": RUNPOD_KEY}, credentials=source)
    with pytest.raises(LaunchwrightError) as info:
        driver.create(SHAPE, IMAGE, ENV, None, label=LABEL)
    assert info.value.context["uncertain"] is True
    assert source.revoked == []


def test_the_manager_gives_the_source_to_runpod() -> None:
    source = Credentials()
    manager = GpuFleetManager(
        {"default": "runpod", "drivers": {"runpod": {"apiKey": RUNPOD_KEY}}}, credentials=source
    )
    driver = manager.driver("runpod")
    assert isinstance(driver, RunpodGpuProvider)
    assert driver.credentials is source
