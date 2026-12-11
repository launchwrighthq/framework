"""The tailscale host join: the key request, the credential file and the failures."""

from __future__ import annotations

import json
from pathlib import Path
from urllib.parse import parse_qs

import httpx
import pytest
from launchwright.gpu.fleet import JOIN_FAILED, HostJoinManager, JoinKey, TailscaleHostJoin
from launchwright.gpu.fleet.drivers.host_join.tailscale import wide_mode
from launchwright.kernel import LaunchwrightError

from ....support.routes import Recorded

SECRET = "tskey-client-kTESTCLIENT-notARealSecret"
TOKEN = "tskey-api-kTESTTOKEN-notARealToken"
API_TOKEN = "tskey-api-kOWN-notARealToken"
SERVER = "https://login.example.test"
TAGS = ["tag:example-host"]
TTL = 600
KEYS_PATH = "/api/v2/tailnet/-/keys"
TOKEN_PATH = "/api/v2/oauth/token"
DEVICES_PATH = "/api/v2/tailnet/-/devices"
API = "https://api.tailscale.com"


def credential_file(tmp_path: Path, text: str = SECRET, mode: int = 0o600) -> Path:
    file = tmp_path / "tailnet-api-credential"
    file.write_text(text + "\n", encoding="utf-8")
    file.chmod(mode)
    return file


def driver(file: Path, platform: str = "linux") -> TailscaleHostJoin:
    cfg = {"credentialFile": str(file), "loginServer": SERVER, "tags": TAGS, "keyTtlSeconds": TTL}
    return TailscaleHostJoin(cfg, platform=platform)


def test_asks_one_single_use_ephemeral_preauthorized_tagged_key_per_host(
    recorded: Recorded, tmp_path: Path
) -> None:
    router = recorded("tailscale.json")
    join = driver(credential_file(tmp_path))
    first, second = join.key("lw-test-speech-000000000001"), join.key("lw-test-speech-000000000002")
    assert first is not None
    assert second is not None
    assert (first.key, first.server) == ("tskey-auth-kTEST1CNTRL-notARealKeyValue1", SERVER)
    assert second.key == "tskey-auth-kTEST2CNTRL-notARealKeyValue2"
    creates = [c.request for c in router.calls if c.request.url.path == KEYS_PATH]
    assert [json.loads(r.content) for r in creates] == [
        {
            "capabilities": {
                "devices": {
                    "create": {
                        "reusable": False,
                        "ephemeral": True,
                        "preauthorized": True,
                        "tags": TAGS,
                    }
                }
            },
            "expirySeconds": TTL,
        }
    ] * 2
    assert {r.headers["authorization"] for r in creates} == {f"Bearer {TOKEN}"}


def test_buys_the_access_token_with_the_oauth_client_secret(
    recorded: Recorded, tmp_path: Path
) -> None:
    router = recorded("tailscale.json")
    driver(credential_file(tmp_path)).key("lw-test-speech-000000000001")
    [grant] = [c.request for c in router.calls if c.request.url.path == TOKEN_PATH]
    assert parse_qs(grant.content.decode()) == {
        "client_id": ["kTESTCLIENT"],
        "client_secret": [SECRET],
    }
    assert grant.headers["content-type"] == "application/x-www-form-urlencoded"


def test_sends_an_api_access_token_as_the_bearer_token(recorded: Recorded, tmp_path: Path) -> None:
    router = recorded("tailscale.json")
    driver(credential_file(tmp_path, "tskey-api-kOWN-notARealToken")).key("lw-test-speech-1")
    assert [c.request.url.path for c in router.calls] == [KEYS_PATH]
    assert router.calls[0].request.headers["authorization"] == "Bearer tskey-api-kOWN-notARealToken"


def test_reads_the_credential_file_at_each_call(recorded: Recorded, tmp_path: Path) -> None:
    router = recorded("tailscale.json")
    file = credential_file(tmp_path, "tskey-api-kOLD-notARealToken")
    join = driver(file)
    join.key("lw-test-speech-1")
    file.write_text("tskey-api-kNEW-notARealToken\n", encoding="utf-8")
    join.key("lw-test-speech-2")
    assert [c.request.headers["authorization"] for c in router.calls] == [
        "Bearer tskey-api-kOLD-notARealToken",
        "Bearer tskey-api-kNEW-notARealToken",
    ]


def test_refuses_a_credential_file_that_the_group_can_read(
    recorded: Recorded, tmp_path: Path
) -> None:
    router = recorded("tailscale.json")
    file = credential_file(tmp_path, mode=0o640)
    with pytest.raises(LaunchwrightError) as info:
        driver(file).key("lw-test-speech-1")
    assert info.value.code == JOIN_FAILED
    assert f"chmod 600 {file}" in info.value.message
    assert SECRET not in str(info.value) + repr(info.value.context)
    assert len(router.calls) == 0


def test_refuses_a_missing_credential_file(recorded: Recorded, tmp_path: Path) -> None:
    recorded("tailscale.json")
    with pytest.raises(LaunchwrightError) as info:
        driver(tmp_path / "none").key("lw-test-speech-1")
    assert info.value.code == JOIN_FAILED
    assert "gpu.fleet.join.drivers.tailscale.credentialFile" in info.value.message


@pytest.mark.parametrize(
    ("mode", "platform", "wide"),
    [
        (0o600, "linux", False),
        (0o400, "darwin", False),
        (0o640, "linux", True),
        (0o604, "darwin", True),
        (0o666, "win32", False),
    ],
)
def test_reads_a_wide_mode_on_linux_and_macos_only(mode: int, platform: str, wide: bool) -> None:
    assert wide_mode(mode, platform) is wide


def test_fails_with_gpu_join_failed_when_the_api_refuses_the_key(
    recorded: Recorded, tmp_path: Path
) -> None:
    recorded("tailscale-refused.json")
    token = "tskey-api-kOWN-notARealToken"
    with pytest.raises(LaunchwrightError) as info:
        driver(credential_file(tmp_path, token)).key("lw-test-speech-1")
    assert info.value.code == JOIN_FAILED
    assert info.value.context["status"] == 403
    assert info.value.__cause__ is not None
    assert token not in str(info.value) + repr(info.value.context)


def test_the_manager_builds_none_by_default_and_tailscale_from_its_keys(tmp_path: Path) -> None:
    assert HostJoinManager({}, platform="linux").driver().name == "none"
    config = {
        "default": "tailscale",
        "drivers": {
            "tailscale": {
                "credentialFile": str(tmp_path / "c"),
                "loginServer": SERVER,
                "tags": TAGS,
            }
        },
    }
    built = HostJoinManager(config, platform="win32").driver()
    assert isinstance(built, TailscaleHostJoin)
    assert (built.platform, built.config.key_ttl_seconds) == ("win32", 900)
    assert built.config.timeout_seconds == 30
    assert built.config.api_url == "https://api.tailscale.com"


def test_deletes_an_unused_key_by_the_id_of_its_create_reply(
    recorded: Recorded, tmp_path: Path
) -> None:
    router = recorded("tailscale.json")
    join = driver(credential_file(tmp_path, API_TOKEN))
    made = join.key("lw-test-speech-000000000001")
    assert made is not None
    assert made.id == "kTEST1CNTRL"
    join.discard(made)
    deletes = [c.request for c in router.calls if c.request.method == "DELETE"]
    assert [r.url.path for r in deletes] == [f"{KEYS_PATH}/kTEST1CNTRL"]
    assert deletes[0].headers["authorization"] == f"Bearer {API_TOKEN}"


def test_takes_a_404_on_a_key_delete_as_a_key_already_gone(
    recorded: Recorded, tmp_path: Path
) -> None:
    router = recorded("tailscale.json")
    router.route(method="DELETE", url__startswith=f"{API}{KEYS_PATH}/").mock(
        side_effect=[httpx.Response(404, json={"message": "not found"})]
    )
    join = driver(credential_file(tmp_path, API_TOKEN))
    join.discard(JoinKey("tskey-auth-kGONE-notARealKeyValue", SERVER, "kGONE"))
    assert [c.request.url.path for c in router.calls] == [f"{KEYS_PATH}/kGONE"]


def test_sends_no_delete_for_a_key_with_no_id(recorded: Recorded, tmp_path: Path) -> None:
    router = recorded("tailscale.json")
    join = driver(credential_file(tmp_path, API_TOKEN))
    join.discard(JoinKey("tskey-auth-kNOID-notARealKeyValue", SERVER))
    assert len(router.calls) == 0


def test_removes_only_the_device_whose_hostname_is_the_node_name_of_the_host(
    recorded: Recorded, tmp_path: Path
) -> None:
    router = recorded("tailscale.json")
    driver(credential_file(tmp_path, API_TOKEN)).remove("lw-test-speech-000000000001")
    assert [(c.request.method, c.request.url.path) for c in router.calls] == [
        ("GET", DEVICES_PATH),
        ("DELETE", "/api/v2/device/nTEST1CNTRL"),
    ]


def test_sends_no_delete_for_a_host_with_no_node(recorded: Recorded, tmp_path: Path) -> None:
    router = recorded("tailscale.json")
    driver(credential_file(tmp_path, API_TOKEN)).remove("lw-test-speech-0000000000ff")
    assert [c.request.method for c in router.calls] == ["GET"]


def test_fails_with_gpu_join_failed_when_the_api_refuses_the_device_list(
    recorded: Recorded, tmp_path: Path
) -> None:
    router = recorded("tailscale.json")
    router.route(method="GET", url=f"{API}{DEVICES_PATH}").mock(
        side_effect=[httpx.Response(403, json={"message": "missing scope devices:core"})]
    )
    with pytest.raises(LaunchwrightError) as info:
        driver(credential_file(tmp_path, API_TOKEN)).remove("lw-test-speech-000000000001")
    assert (info.value.code, info.value.context["status"]) == (JOIN_FAILED, 403)
    assert API_TOKEN not in str(info.value) + repr(info.value.context)


def test_gives_each_tailnet_api_request_the_configured_time_limit(
    recorded: Recorded, tmp_path: Path
) -> None:
    router = recorded("tailscale.json")
    cfg = {
        "credentialFile": str(credential_file(tmp_path, API_TOKEN)),
        "loginServer": SERVER,
        "tags": TAGS,
        "timeoutSeconds": 4,
    }
    TailscaleHostJoin(cfg).key("lw-test-speech-1")
    assert router.calls[0].request.extensions["timeout"]["read"] == 4
