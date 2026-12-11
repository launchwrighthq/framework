"""The command lines of the host join, its node name, the key file and the redaction of the key."""

from __future__ import annotations

import stat
from pathlib import Path

import pytest
from launchwright.gpu.agent import AgentSettings
from launchwright.gpu.agent.services.join import (
    daemon_argv,
    logout_argv,
    redact,
    up_argv,
    write_key_file,
)
from launchwright.gpu.fleet.drivers.host_join.contract import node_name

SOCKET = Path("/run/example/tailscaled.sock")
KEY_FILE = Path("/run/example/auth-key")
KEY = "tskey-auth-kTEST1CNTRL-notARealKeyValue1"


def test_starts_the_daemon_in_user_space_with_state_in_memory_and_a_loopback_proxy() -> None:
    assert daemon_argv("tailscaled", SOCKET, 41234) == [
        "tailscaled",
        "--tun=userspace-networking",
        "--state=mem:",
        f"--socket={SOCKET}",
        "--outbound-http-proxy-listen=127.0.0.1:41234",
    ]


def test_joins_with_the_key_file_the_server_and_the_node_name() -> None:
    assert up_argv("tailscale", SOCKET, KEY_FILE, "https://login.example.test", "lw-host-abc") == [
        "tailscale",
        f"--socket={SOCKET}",
        "up",
        f"--auth-key=file:{KEY_FILE}",
        "--login-server=https://login.example.test",
        "--hostname=lw-host-abc",
    ]
    assert logout_argv("tailscale", SOCKET) == ["tailscale", f"--socket={SOCKET}", "logout"]


def test_writes_the_key_to_a_new_file_that_only_the_owner_can_read(tmp_path: Path) -> None:
    path = tmp_path / "auth-key"
    write_key_file(path, KEY)
    assert path.read_text(encoding="utf-8") == KEY
    assert stat.S_IMODE(path.stat().st_mode) == 0o600
    with pytest.raises(FileExistsError):
        write_key_file(path, KEY)


def test_names_the_node_after_the_last_twelve_characters_of_the_host_id() -> None:
    assert node_name("019AB3C4-D5E6-7F80-9123-456789ABCDEF") == "lw-host-456789abcdef"


def test_gives_a_host_label_the_node_name_of_its_host_id() -> None:
    host_id = "019ab3c4-d5e6-7f80-9123-456789abcdef"
    assert node_name(f"lw-dev-speech-{host_id[-12:]}") == node_name(host_id)


def test_redacts_the_key_and_joins_the_lines() -> None:
    assert redact(f"backend error:\n invalid key {KEY}\n", KEY) == (
        "backend error: invalid key <redacted>"
    )


def test_defaults_the_binaries_to_names_on_the_path_and_reads_other_ones() -> None:
    base = {"families": {}, "services": []}
    assert AgentSettings.model_validate(base).join.model_dump() == {
        "tailscale": "tailscale",
        "tailscaled": "tailscaled",
        "timeout_seconds": 60.0,
        "daemon_stop_seconds": 10.0,
    }
    given = {"tailscale": "/opt/ts/tailscale", "tailscaled": "/opt/ts/tailscaled"}
    join = {**given, "timeoutSeconds": 5, "daemonStopSeconds": 3}
    tools = AgentSettings.model_validate({**base, "join": join}).join
    assert (tools.tailscale, tools.tailscaled, tools.timeout_seconds) == (
        "/opt/ts/tailscale",
        "/opt/ts/tailscaled",
        5,
    )
    assert tools.daemon_stop_seconds == 3
