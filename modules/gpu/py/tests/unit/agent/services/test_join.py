"""The command lines of the host join, its node name and the redaction of the key."""

from __future__ import annotations

from pathlib import Path

from launchwright.gpu.agent import AgentSettings
from launchwright.gpu.agent.services.join import (
    daemon_argv,
    logout_argv,
    node_name,
    redact,
    up_argv,
)

SOCKET = Path("/run/example/tailscaled.sock")
KEY = "tskey-auth-kTEST1CNTRL-notARealKeyValue1"


def test_starts_the_daemon_in_user_space_with_state_in_memory_and_a_loopback_proxy() -> None:
    assert daemon_argv("tailscaled", SOCKET, 41234) == [
        "tailscaled",
        "--tun=userspace-networking",
        "--state=mem:",
        f"--socket={SOCKET}",
        "--outbound-http-proxy-listen=127.0.0.1:41234",
    ]


def test_joins_with_the_key_the_server_and_the_node_name() -> None:
    assert up_argv("tailscale", SOCKET, KEY, "https://login.example.test", "lw-host-abc") == [
        "tailscale",
        f"--socket={SOCKET}",
        "up",
        f"--auth-key={KEY}",
        "--login-server=https://login.example.test",
        "--hostname=lw-host-abc",
    ]
    assert logout_argv("tailscale", SOCKET) == ["tailscale", f"--socket={SOCKET}", "logout"]


def test_names_the_node_after_the_last_twelve_characters_of_the_host_id() -> None:
    assert node_name("019AB3C4-D5E6-7F80-9123-456789ABCDEF") == "lw-host-456789abcdef"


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
    }
    given = {"tailscale": "/opt/ts/tailscale", "tailscaled": "/opt/ts/tailscaled"}
    tools = AgentSettings.model_validate({**base, "join": {**given, "timeoutSeconds": 5}}).join
    assert (tools.tailscale, tools.tailscaled, tools.timeout_seconds) == (
        "/opt/ts/tailscale",
        "/opt/ts/tailscaled",
        5,
    )
