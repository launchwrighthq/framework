"""Request shapes and error mapping of the real drivers, on recorded replies."""

from __future__ import annotations

import json

import httpx
import pytest
import respx
from launchwright.gpu.fleet import (
    FakeGpuProvider,
    LocalDockerGpuProvider,
    PullCredential,
    RunpodGpuProvider,
    RunpodServerlessGpuProvider,
    VastGpuProvider,
)
from launchwright.gpu.testing import ENV, IMAGE, LABEL, SHAPE
from launchwright.gpu_image import FakeDockerClient
from launchwright.kernel import LaunchwrightError

from ....support.routes import Recorded

RUNPOD_KEY = "rp-test-not-a-key-0123456789abcdef"
VAST_KEY = "vast-test-not-a-key-0123456789abcdef"
REGISTRY = {"server": "ghcr.io", "username": "bot", "password": "ghp-test-not-a-token"}


def body(router: respx.MockRouter) -> dict[str, object]:
    return dict(json.loads(router.calls.last.request.content))


def test_runpod_create_sends_one_type_no_ports_and_the_entrypoint(recorded: Recorded) -> None:
    router = recorded("runpod.json")
    machine = RunpodGpuProvider({"apiKey": RUNPOD_KEY}).create(
        SHAPE, IMAGE, ENV, "ssh-ed25519 AAAA test", label=LABEL
    )
    assert machine.id == "pod-abc123"
    assert machine.price_minor == 164
    sent = body(router)
    assert sent["gpu"] == {"id": "NVIDIA A100 80GB PCIe", "count": SHAPE.gpus}
    assert (sent["image"], sent["name"], sent["cloud"]) == (IMAGE, LABEL, "SECURE")
    assert sent["disk"] == SHAPE.disk_gb
    assert sent["ports"] == []
    assert sent["entrypoint"] == ["/bin/bash", "-c", "lw-gpu-host"]
    assert sent["cmd"] == []
    assert sent["env"] == {**ENV, "PUBLIC_KEY": "ssh-ed25519 AAAA test"}
    assert "registry" not in sent
    assert router.calls.last.request.headers["user-agent"].startswith("curl/")


def test_runpod_offers_skip_cards_without_memory_and_under_the_floor(recorded: Recorded) -> None:
    recorded("runpod.json")
    wide = SHAPE.model_copy(update={"gpu_names": (), "max_price_minor": 1000})
    offers = RunpodGpuProvider({"apiKey": RUNPOD_KEY}).offers(wide)
    assert [o.offer_id for o in offers] == [
        "NVIDIA A100 80GB PCIe",
        "NVIDIA A100-SXM4-80GB",
        "NVIDIA H100 80GB HBM3",
    ]


def test_runpod_registry_auth_creates_once_and_goes_with_a_private_image(
    recorded: Recorded,
) -> None:
    router = recorded("runpod.json")
    driver = RunpodGpuProvider({"apiKey": RUNPOD_KEY, "registry": REGISTRY})
    first = driver.registry_auth()
    assert (first.ref, first.created) == ("reg-1", True)
    assert driver.registry_auth().created is False
    driver.create(SHAPE, IMAGE, ENV, None, label=LABEL)
    assert body(router)["registry"] == "reg-1"
    posts = [c for c in router.calls if c.request.url.path.endswith("/registries")]
    assert [c.request.method for c in posts] == ["GET", "POST"]


@pytest.mark.parametrize(
    "detail",
    [
        "There are no instances currently available",
        "There are no longer any instances available with the requested specifications.",
    ],
)
def test_runpod_capacity_refusal_on_a_400(recorded: Recorded, detail: str) -> None:
    router = recorded("runpod.json")
    router.route(method="POST", url="https://api.runpod.io/v2/pods").mock(
        return_value=httpx.Response(
            400, json={"title": "Bad Request", "status": 400, "detail": detail}
        )
    )
    with pytest.raises(LaunchwrightError) as info:
        RunpodGpuProvider({"apiKey": RUNPOD_KEY}).create(SHAPE, IMAGE, ENV, None, label=LABEL)
    assert info.value.code == "gpu.provider.capacity"
    assert info.value.context["uncertain"] is False


def test_runpod_refuses_spot_and_a_foreign_currency(recorded: Recorded) -> None:
    recorded("runpod.json")
    driver = RunpodGpuProvider({"apiKey": RUNPOD_KEY})
    with pytest.raises(LaunchwrightError) as spot:
        driver.create(SHAPE.model_copy(update={"spot": True}), IMAGE, ENV, None, label=LABEL)
    assert spot.value.code == "gpu.provider.unsupported"
    with pytest.raises(LaunchwrightError) as eur:
        driver.offers(SHAPE.model_copy(update={"currency": "EUR"}))
    assert eur.value.code == "gpu.provider.currency"


def test_runpod_logs_give_the_line_of_each_event(recorded: Recorded) -> None:
    recorded("runpod.json")
    logs = RunpodGpuProvider({"apiKey": RUNPOD_KEY}).logs("pod-abc123", tail=10)
    assert logs == "model loaded\nbroker registered"


@pytest.mark.parametrize(("given", "read"), [({}, 10), ({"logsTimeoutSeconds": 4}, 4)])
def test_runpod_logs_read_the_stream_with_the_logs_timeout(
    recorded: Recorded, given: dict[str, float], read: float
) -> None:
    router = recorded("runpod.json")
    RunpodGpuProvider({"apiKey": RUNPOD_KEY, **given}).logs("pod-abc123", tail=10)
    [call] = [c for c in router.calls if c.request.url.path.endswith("/logs")]
    assert call.request.extensions["timeout"]["read"] == read


def test_runpod_list_follows_the_cursor_to_the_last_page(recorded: Recorded) -> None:
    router = recorded("runpod.json")
    first = {
        "pods": [{"id": "pod-1", "name": f"{LABEL}-a", "status": "RUNNING", "cost": 0.2}],
        "pagination": {"hasNextPage": True, "nextCursor": "c2"},
    }
    last = {
        "pods": [{"id": "pod-2", "name": f"{LABEL}-b", "status": "PROVISIONING", "cost": 0.2}],
        "pagination": {"hasNextPage": False, "nextCursor": None},
    }
    router.route(method="GET", url__startswith="https://api.runpod.io/v2/pods?").mock(
        side_effect=[httpx.Response(200, json=first), httpx.Response(200, json=last)]
    )
    machines = RunpodGpuProvider({"apiKey": RUNPOD_KEY}).list(LABEL)
    assert [(m.id, m.state, m.price_minor) for m in machines] == [
        ("pod-1", "running", 20),
        ("pod-2", "starting", 20),
    ]
    queries = [c.request.url.params for c in router.calls if c.request.method == "GET"]
    assert [dict(q) for q in queries] == [{"limit": "1000"}, {"limit": "1000", "cursor": "c2"}]


def test_runpod_list_refuses_a_reply_without_pods(recorded: Recorded) -> None:
    router = recorded("runpod.json")
    router.route(method="GET", url__startswith="https://api.runpod.io/v2/pods?").mock(
        return_value=httpx.Response(200, json=[])
    )
    with pytest.raises(LaunchwrightError) as info:
        RunpodGpuProvider({"apiKey": RUNPOD_KEY}).list(LABEL)
    assert info.value.code == "gpu.provider.bad_reply"


def test_runpod_community_cloud_is_untrusted() -> None:
    assert RunpodGpuProvider({"apiKey": RUNPOD_KEY}).env_policy() == "trusted"
    community = RunpodGpuProvider({"apiKey": RUNPOD_KEY, "cloudType": "COMMUNITY"})
    assert community.env_policy() == "untrusted"


def test_a_refused_key_never_shows_in_the_error(recorded: Recorded) -> None:
    router = recorded("vast.json")
    router.route(
        method="GET", url__startswith="https://console.vast.ai/api/v1/instances/?limit=1"
    ).mock(return_value=httpx.Response(401, json={"error": "auth_error", "msg": VAST_KEY}))
    with pytest.raises(LaunchwrightError) as info:
        VastGpuProvider({"apiKey": VAST_KEY}).key_check()
    assert info.value.code == "gpu.provider.key_invalid"
    assert VAST_KEY not in str(info.value)
    assert VAST_KEY not in repr(info.value.context)


def test_vast_search_states_verified_and_the_vram_floor(recorded: Recorded) -> None:
    router = recorded("vast.json")
    offers = VastGpuProvider({"apiKey": VAST_KEY}).offers(SHAPE)
    assert [o.offer_id for o in offers] == ["1002", "1001"]
    sent = body(router)
    assert sent["verified"] == {"eq": True}
    assert sent["gpu_ram"] == {"gte": 76293}
    assert sent["dph_total"] == {"lte": 2.5}
    assert sent["gpu_name"] == {"in": ["NVIDIA A100 80GB PCIe"]}


def test_vast_names_the_machine_and_the_owner_of_each_offer(recorded: Recorded) -> None:
    recorded("vast.json")
    offers = VastGpuProvider({"apiKey": VAST_KEY}).offers(SHAPE)
    assert [(o.offer_id, o.machine, o.owner) for o in offers] == [
        ("1002", "12", "502"),
        ("1001", "11", "501"),
    ]
    assert [dict(o.detail) for o in offers] == [{"geolocation": "DE"}, {"geolocation": "US"}]


def test_vast_leaves_the_machine_and_the_owner_empty_when_the_row_has_none(
    recorded: Recorded,
) -> None:
    router = recorded("vast.json")
    row = {"id": 1009, "dph_total": 1.0, "gpu_ram": 81920, "gpu_name": "A100 PCIE"}
    router.route(method="POST", url="https://console.vast.ai/api/v0/bundles/").mock(
        return_value=httpx.Response(200, json={"offers": [row]})
    )
    (offer,) = VastGpuProvider({"apiKey": VAST_KEY}).offers(SHAPE)
    assert (offer.offer_id, offer.machine, offer.owner) == ("1009", None, None)


def test_fake_gives_each_offer_the_machine_and_the_owner_of_its_config() -> None:
    driver = FakeGpuProvider(
        {
            "offers": [
                {"priceMinor": 90, "machine": "m-1", "owner": "o-1"},
                {"priceMinor": 150},
            ]
        }
    )
    assert [(o.price_minor, o.machine, o.owner) for o in driver.offers(SHAPE)] == [
        (90, "m-1", "o-1"),
        (150, None, None),
    ]
    assert driver.offers(SHAPE) == driver.offers(SHAPE)


def test_vast_create_uses_the_args_runtype_and_the_registry_login(recorded: Recorded) -> None:
    router = recorded("vast.json")
    driver = VastGpuProvider({"apiKey": VAST_KEY, "registry": REGISTRY})
    machine = driver.create(SHAPE, IMAGE, ENV, None, label=LABEL)
    assert machine.id == "7001"
    sent = body(router)
    assert sent["runtype"] == "args"
    assert sent["onstart"] == "/bin/bash"
    assert sent["args"] == ["-c", "lw-gpu-host"]
    assert sent["image_login"] == "-u bot -p ghp-test-not-a-token ghcr.io"
    assert sent["env"] == ENV
    assert driver.env_policy() == "untrusted"


class Credentials:
    """A pull credential source that records what it issued and revoked."""

    server = "ghcr.io"

    def __init__(self) -> None:
        self.issued: list[str] = []
        self.revoked: list[str] = []

    def issue(self, label: str) -> PullCredential:
        self.issued.append(label)
        return PullCredential("x-access-token", f"ghs-machine-{len(self.issued)}", self.server)

    def revoke(self, label: str) -> None:
        self.revoked.append(label)


def test_vast_sends_a_pull_credential_of_its_own_to_each_machine(recorded: Recorded) -> None:
    router = recorded("vast.json")
    source = Credentials()
    driver = VastGpuProvider({"apiKey": VAST_KEY, "registry": REGISTRY}, credentials=source)
    driver.create(SHAPE, IMAGE, ENV, None, label=LABEL)
    assert body(router)["image_login"] == "-u x-access-token -p ghs-machine-1 ghcr.io"
    assert "ghp-test-not-a-token" not in router.calls.last.request.content.decode()
    assert source.issued == [LABEL]
    assert driver.supports("pullCredential")
    driver.revoke_credential(LABEL)
    assert source.revoked == [LABEL]
    assert "ghs-machine-1" not in repr(source.issue(LABEL))


def test_vast_revokes_the_credential_of_a_create_that_surely_failed(recorded: Recorded) -> None:
    router = recorded("vast.json")
    router.route(method="PUT", url="https://console.vast.ai/api/v0/asks/1002/").mock(
        return_value=httpx.Response(410, json={"error": "no_such_ask"})
    )
    source = Credentials()
    driver = VastGpuProvider({"apiKey": VAST_KEY}, credentials=source)
    with pytest.raises(LaunchwrightError):
        driver.create(SHAPE, IMAGE, ENV, None, label=LABEL)
    assert source.revoked == [LABEL]


def test_vast_keeps_the_credential_of_an_uncertain_create(recorded: Recorded) -> None:
    router = recorded("vast.json")
    router.route(method="PUT", url="https://console.vast.ai/api/v0/asks/1002/").mock(
        return_value=httpx.Response(200, json={"success": True})
    )
    source = Credentials()
    driver = VastGpuProvider({"apiKey": VAST_KEY}, credentials=source)
    with pytest.raises(LaunchwrightError) as info:
        driver.create(SHAPE, IMAGE, ENV, None, label=LABEL)
    assert info.value.context["uncertain"] is True
    assert source.revoked == []


def test_vast_a_gone_offer_is_a_capacity_refusal(recorded: Recorded) -> None:
    router = recorded("vast.json")
    router.route(method="PUT", url="https://console.vast.ai/api/v0/asks/1002/").mock(
        return_value=httpx.Response(410, json={"error": "no_such_ask"})
    )
    with pytest.raises(LaunchwrightError) as info:
        VastGpuProvider({"apiKey": VAST_KEY}).create(SHAPE, IMAGE, ENV, None, label=LABEL)
    assert info.value.code == "gpu.provider.capacity"


def test_vast_an_account_with_no_credit_is_not_a_refused_request(recorded: Recorded) -> None:
    router = recorded("vast.json")
    router.route(method="PUT", url="https://console.vast.ai/api/v0/asks/1002/").mock(
        return_value=httpx.Response(400, json={"error": "insufficient_credit"})
    )
    with pytest.raises(LaunchwrightError) as info:
        VastGpuProvider({"apiKey": VAST_KEY}).create(SHAPE, IMAGE, ENV, None, label=LABEL)
    assert info.value.code == "gpu.provider.no_credit"
    assert info.value.context["status"] == 400
    assert info.value.context["uncertain"] is False


def test_vast_a_create_reply_that_names_no_credit_is_no_credit(recorded: Recorded) -> None:
    router = recorded("vast.json")
    router.route(method="PUT", url="https://console.vast.ai/api/v0/asks/1002/").mock(
        return_value=httpx.Response(200, json={"success": False, "msg": "insufficient_credit"})
    )
    with pytest.raises(LaunchwrightError) as info:
        VastGpuProvider({"apiKey": VAST_KEY}).create(SHAPE, IMAGE, ENV, None, label=LABEL)
    assert info.value.code == "gpu.provider.no_credit"


def test_vast_reap_dead_destroys_only_the_dead_of_the_prefix(recorded: Recorded) -> None:
    router = recorded("vast.json")
    dead = VastGpuProvider({"apiKey": VAST_KEY}).reap_dead("lw-test-")
    assert [m.id for m in dead] == ["7002"]
    deletes = [c.request.url.path for c in router.calls if c.request.method == "DELETE"]
    assert deletes == ["/api/v0/instances/7002/"]


SERVERLESS_URL = "https://api.runpod.io/v2/serverless"
CATALOG_URL = "https://api.runpod.io/v2/catalog/gpus"


def test_serverless_create_sends_the_pool_of_the_offered_type_and_the_image(
    recorded: Recorded,
) -> None:
    router = recorded("runpod-serverless.json")
    driver = RunpodServerlessGpuProvider({"apiKey": RUNPOD_KEY, "workersMax": 3})
    machine = driver.create(SHAPE, IMAGE, ENV, None, label=LABEL)
    assert (machine.id, machine.price_minor) == ("ep-abc", 164)
    sent = body(router)
    assert sent["gpu"] == {
        "pools": ["AMPERE_80"],
        "count": SHAPE.gpus,
        "excludedTypes": ["NVIDIA A100-SXM4-80GB"],
    }
    assert (sent["name"], sent["type"], sent["image"]) == (LABEL, "QUEUE", IMAGE)
    assert sent["workers"] == {"min": 0, "max": 3, "idleTimeout": 5}
    assert sent["scaling"] == {"type": "QUEUE_DELAY", "queueDelay": 4}
    assert (sent["timeout"], sent["flashboot"]) == (600_000, "FLASHBOOT")
    assert sent["entrypoint"] == ["/bin/bash", "-c", "lw-gpu-host"]
    assert (sent["cmd"], sent["ports"], sent["env"]) == ([], [], ENV)
    assert "templateId" not in sent
    assert "registry" not in sent
    posts = [c.request.url.path for c in router.calls if c.request.method == "POST"]
    assert posts == ["/graphql", "/v2/serverless"]


def test_serverless_destroy_deletes_only_the_endpoint(recorded: Recorded) -> None:
    router = recorded("runpod-serverless.json")
    driver = RunpodServerlessGpuProvider({"apiKey": RUNPOD_KEY})
    driver.destroy("ep-abc")
    driver.destroy("missing-0")
    deletes = [c.request.url.path for c in router.calls if c.request.method == "DELETE"]
    assert deletes == ["/v2/serverless/ep-abc", "/v2/serverless/missing-0"]


def test_serverless_offers_only_types_in_a_serverless_pool(recorded: Recorded) -> None:
    router = recorded("runpod-serverless.json")
    router.route(method="GET", url=CATALOG_URL).mock(
        return_value=httpx.Response(
            200,
            json={
                "gpus": [
                    {"id": "NVIDIA A100 80GB PCIe", "pool": None},
                    {"id": "NVIDIA A100-SXM4-80GB", "pool": "AMPERE_80"},
                ]
            },
        )
    )
    wide = SHAPE.model_copy(update={"gpu_names": (), "max_price_minor": 1000})
    driver = RunpodServerlessGpuProvider({"apiKey": RUNPOD_KEY})
    assert [o.offer_id for o in driver.offers(wide)] == ["NVIDIA A100-SXM4-80GB"]


def test_serverless_create_refuses_an_offer_in_no_pool(recorded: Recorded) -> None:
    router = recorded("runpod-serverless.json")
    router.route(method="GET", url=CATALOG_URL).mock(
        return_value=httpx.Response(200, json={"gpus": [{"id": "NVIDIA A100 80GB PCIe"}]})
    )
    driver = RunpodServerlessGpuProvider({"apiKey": RUNPOD_KEY})
    offer = RunpodGpuProvider({"apiKey": RUNPOD_KEY}).offers(SHAPE)[0]
    with pytest.raises(LaunchwrightError) as info:
        driver.create(SHAPE, IMAGE, ENV, None, label=LABEL, offer=offer)
    assert info.value.code == "gpu.provider.no_offer"
    assert not [c for c in router.calls if c.request.url.path == "/v2/serverless"]


def test_serverless_list_follows_the_cursor_to_the_last_page(recorded: Recorded) -> None:
    router = recorded("runpod-serverless.json")
    first = {
        "endpoints": [{"id": "ep-1", "name": f"{LABEL}-a"}, {"id": "ep-x", "name": "other"}],
        "pagination": {"hasNextPage": True, "nextCursor": "c2"},
    }
    last = {
        "endpoints": [{"id": "ep-2", "name": f"{LABEL}-b"}],
        "pagination": {"hasNextPage": False, "nextCursor": None},
    }
    router.route(method="GET", url__startswith=f"{SERVERLESS_URL}?").mock(
        side_effect=[httpx.Response(200, json=first), httpx.Response(200, json=last)]
    )
    machines = RunpodServerlessGpuProvider({"apiKey": RUNPOD_KEY}).list(LABEL)
    assert [m.id for m in machines] == ["ep-1", "ep-2"]
    queries = [c.request.url.params for c in router.calls if c.request.method == "GET"]
    assert [dict(q) for q in queries] == [{"limit": "1000"}, {"limit": "1000", "cursor": "c2"}]


def test_serverless_list_refuses_a_reply_without_endpoints(recorded: Recorded) -> None:
    router = recorded("runpod-serverless.json")
    router.route(method="GET", url__startswith=f"{SERVERLESS_URL}?").mock(
        return_value=httpx.Response(200, json=[])
    )
    with pytest.raises(LaunchwrightError) as info:
        RunpodServerlessGpuProvider({"apiKey": RUNPOD_KEY}).list(LABEL)
    assert info.value.code == "gpu.provider.bad_reply"


def test_local_docker_takes_a_free_slot_and_fills_it() -> None:
    docker = FakeDockerClient()
    driver = LocalDockerGpuProvider(
        {"hosts": [{"name": "box1", "vramGb": 80, "dockerHost": "ssh://deploy@192.0.2.10"}]},
        docker=docker,
    )
    machine = driver.create(SHAPE, IMAGE, ENV, None, label=LABEL)
    assert machine.id.startswith("box1/")
    assert docker.runs[0].host == "ssh://deploy@192.0.2.10"
    assert driver.offers(SHAPE) == []


def test_local_docker_runs_a_host_network_slot_on_the_host_network() -> None:
    docker = FakeDockerClient()
    driver = LocalDockerGpuProvider(
        {"hosts": [{"name": "box1", "vramGb": 80, "network": "host"}]}, docker=docker
    )
    driver.create(SHAPE, IMAGE, ENV, None, label=LABEL)
    assert docker.runs[0].spec.network == "host"


def test_local_docker_keeps_the_bridge_network_by_default() -> None:
    docker = FakeDockerClient()
    driver = LocalDockerGpuProvider({"hosts": [{"name": "box1", "vramGb": 80}]}, docker=docker)
    driver.create(SHAPE, IMAGE, ENV, None, label=LABEL)
    assert docker.runs[0].spec.network == "bridge"


def test_local_docker_refuses_an_unknown_network() -> None:
    with pytest.raises(ValueError, match="network"):
        LocalDockerGpuProvider(
            {"hosts": [{"name": "box1", "vramGb": 80, "network": "none"}]},
            docker=FakeDockerClient(),
        )


def test_each_driver_reports_the_memory_of_one_gpu_of_an_offer(recorded: Recorded) -> None:
    recorded("vast.json")
    recorded("runpod.json")
    drivers = (
        VastGpuProvider({"apiKey": VAST_KEY}),
        RunpodGpuProvider({"apiKey": RUNPOD_KEY}),
        FakeGpuProvider({"offers": [{"priceMinor": 90, "vramGb": 80}]}),
        LocalDockerGpuProvider(
            {"hosts": [{"name": "box1", "vramGb": 80}]}, docker=FakeDockerClient()
        ),
    )
    assert {d.name: {o.vram_gb for o in d.offers(SHAPE)} for d in drivers} == {
        "vast": {80},
        "runpod": {80},
        "fake": {80},
        "local-docker": {80},
    }
