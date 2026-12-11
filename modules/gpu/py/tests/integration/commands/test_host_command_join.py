"""The host agent with a join key: stub ``tailscale`` binaries and a recording HTTP proxy.

The broker URL names a host that no DNS holds, so a broker call that skips the proxy fails.
"""

from __future__ import annotations

import io
import json
import logging
import os
import sys
import threading
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import httpx
import pytest
from launchwright.gpu.agent import BROKER_PROXY, AgentSettings, VramReading
from launchwright.gpu.commands.host_command import agent_main, run_agent
from launchwright.gpu.testing import FakeSpawner

SPEECH = "speech.transcribe"
KEY = "tskey-auth-kTEST1CNTRL-notARealKeyValue1"
SERVER = "https://login.example.test"
BROKER = "http://broker.example.test"
HOST = "019ab3c4-d5e6-7f80-9123-456789abcdef"
NODE = "lw-host-456789abcdef"

DAEMON_STUB = """#!{python}
import pathlib, signal, sys
log = pathlib.Path({log!r})
def stop(*_):
    with log.open("a") as out:
        out.write("tailscaled stopped\\n")
    sys.exit(0)
signal.signal(signal.SIGTERM, stop)
with log.open("a") as out:
    out.write("tailscaled " + " ".join(sys.argv[1:]) + "\\n")
for arg in sys.argv[1:]:
    if arg.startswith("--socket="):
        pathlib.Path(arg.split("=", 1)[1]).touch()
while True:
    signal.pause()
"""

CLI_STUB = """#!{python}
import os, pathlib, stat, sys
log = pathlib.Path({log!r})
with log.open("a") as out:
    out.write("tailscale " + " ".join(sys.argv[1:]) + "\\n")
    own = sorted(k for k in os.environ if k.startswith("LW_"))
    out.write("tailscale env " + ",".join(own) + "\\n")
    if "up" in sys.argv:
        given = next(a for a in sys.argv if a.startswith("--auth-key=")).split("=", 1)[1]
        file = pathlib.Path(given.removeprefix("file:"))
        key = file.read_text()
        mode = stat.S_IMODE(file.stat().st_mode)
        out.write(f"tailscale key file {{mode:o}} {{key == {key!r}}}\\n")
    if "logout" in sys.argv:
        socket = next(a for a in sys.argv if a.startswith("--socket=")).split("=", 1)[1]
        gone = not (pathlib.Path(socket).parent / "auth-key").exists()
        out.write(f"tailscale key file gone {{gone}}\\n")
if "up" in sys.argv and pathlib.Path({fail!r}).exists():
    sys.stderr.write("backend error: invalid key " + key + "\\n")
    sys.exit(1)
"""


class Stubs:
    """The two stub binaries. ``lines`` gives what they ran, in order."""

    def __init__(self, folder: Path) -> None:
        self.log = folder / "calls.log"
        self.fail = folder / "fail"
        self.tailscaled = self._write(folder / "tailscaled", DAEMON_STUB)
        self.tailscale = self._write(folder / "tailscale", CLI_STUB)

    def _write(self, path: Path, text: str) -> str:
        script = text.format(
            python=sys.executable, log=str(self.log), fail=str(self.fail), key=KEY
        )
        path.write_text(script, encoding="utf-8")
        path.chmod(0o755)
        return str(path)

    def lines(self) -> list[str]:
        return self.log.read_text(encoding="utf-8").splitlines() if self.log.exists() else []


class RecordingProxy:
    """A loopback HTTP proxy that answers each broker call itself. ``seen`` holds the URL of each
    request with the stub lines that existed when it came."""

    def __init__(self, stubs: Stubs) -> None:
        self.seen: list[tuple[str, list[str]]] = []
        proxy = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self) -> None:
                self.rfile.read(int(self.headers.get("content-length", "0")))
                proxy.seen.append((self.path, stubs.lines()))
                register = self.path.endswith("/v1/hosts/register")
                reply = (
                    {"host_id": "h1", "services": [SPEECH], "lease_ms": 60000, "beat_seconds": 5}
                    if register
                    else {"drain": False}
                )
                body = json.dumps(reply).encode()
                self.send_response(200)
                self.send_header("content-type", "application/json")
                self.send_header("content-length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, format: str, *args: object) -> None:
                return

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.port: int = self.server.server_address[1]
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)


@pytest.fixture
def stubs(tmp_path: Path) -> Stubs:
    return Stubs(tmp_path)


@pytest.fixture
def proxy(stubs: Stubs) -> Iterator[RecordingProxy]:
    recording = RecordingProxy(stubs)
    recording.thread.start()
    yield recording
    recording.server.shutdown()
    recording.server.server_close()


def agent_config(tmp_path: Path, stubs: Stubs) -> dict[str, object]:
    return {
        "families": {"speech": "/opt/svc/speech/bin/python"},
        "services": [{"name": SPEECH, "family": "speech", "entry": "app.speech:serve"}],
        "stateDir": str(tmp_path / "state"),
        "releaseRoot": str(tmp_path / "lw"),
        "join": {"tailscale": stubs.tailscale, "tailscaled": stubs.tailscaled},
    }


def settings(tmp_path: Path, stubs: Stubs) -> AgentSettings:
    return AgentSettings.model_validate(agent_config(tmp_path, stubs))


def host_env(**more: str) -> dict[str, str]:
    return {
        "PATH": os.environ["PATH"],
        "LW_BROKER_URL": BROKER,
        "LW_BROKER_TOKEN": "lwb.h1.secret",
        "LW_HOST_ID": HOST,
        **more,
    }


JOIN = {"LW_JOIN_KEY": KEY, "LW_JOIN_SERVER": SERVER}


async def test_joins_before_the_first_broker_call_and_sends_each_call_through_the_proxy(
    tmp_path: Path, stubs: Stubs, proxy: RecordingProxy, caplog: pytest.LogCaptureFixture
) -> None:
    spawner = FakeSpawner()
    with caplog.at_level(logging.DEBUG, logger="launchwright"):
        await run_agent(
            settings(tmp_path, stubs),
            host_env(**JOIN),
            once=True,
            spawner=spawner,
            vram=lambda: VramReading(81_920, 40_000),
            join_port=lambda: proxy.port,
        )
    assert [url for url, _ in proxy.seen] == [
        f"{BROKER}/v1/hosts/register",
        f"{BROKER}/v1/hosts/beat",
    ]
    daemon, up, up_env, key_file = proxy.seen[0][1]
    socket = next(a for a in daemon.split() if a.startswith("--socket="))
    folder = Path(socket.split("=", 1)[1]).parent
    assert daemon == (
        f"tailscaled --tun=userspace-networking --state=mem: {socket} "
        f"--outbound-http-proxy-listen=127.0.0.1:{proxy.port}"
    )
    assert up == (
        f"tailscale {socket} up --auth-key=file:{folder / 'auth-key'} "
        f"--login-server={SERVER} --hostname={NODE}"
    )
    assert KEY not in up
    # The stub read the key from a file with mode 0600.
    assert key_file == "tailscale key file 600 True"
    # The binaries get no join key and no broker token in their env.
    assert up_env == "tailscale env LW_BROKER_URL,LW_HOST_ID,LW_JOIN_SERVER"
    assert stubs.lines()[4:] == [
        f"tailscale {socket} logout",
        up_env,
        "tailscale key file gone True",
        "tailscaled stopped",
    ]
    assert not folder.exists()
    replica_env = spawner.processes[0].spec.env
    assert replica_env[BROKER_PROXY] == f"http://127.0.0.1:{proxy.port}"
    assert "LW_JOIN_KEY" not in replica_env
    logged = "\n".join(f"{r.getMessage()} {vars(r)!r}" for r in caplog.records)
    assert NODE in logged
    assert KEY not in logged


def test_ends_with_exit_1_and_one_line_without_the_key_when_the_join_fails(
    tmp_path: Path, stubs: Stubs, proxy: RecordingProxy, caplog: pytest.LogCaptureFixture
) -> None:
    stubs.fail.touch()
    config = tmp_path / "gpu-agent.json"
    config.write_text(json.dumps(agent_config(tmp_path, stubs)), encoding="utf-8")
    err = io.StringIO()
    with caplog.at_level(logging.DEBUG, logger="launchwright"):
        code = agent_main(["--config", str(config), "--once"], env=host_env(**JOIN), err=err)
    assert code == 1
    assert err.getvalue() == (
        "lw-gpu-agent: the join of this host "
        f"({stubs.tailscale} up) ended with code 1: backend error: invalid key <redacted>\n"
    )
    assert proxy.seen == []
    assert stubs.lines()[-1] == "tailscaled stopped"
    assert KEY not in "\n".join(f"{r.getMessage()} {vars(r)!r}" for r in caplog.records)


async def test_starts_no_daemon_without_a_join_key(tmp_path: Path, stubs: Stubs) -> None:
    paths: list[str] = []

    def answer(request: httpx.Request) -> httpx.Response:
        paths.append(request.url.path)
        if request.url.path == "/v1/hosts/register":
            reply = {"host_id": "h1", "services": [SPEECH], "lease_ms": 60000, "beat_seconds": 5}
            return httpx.Response(200, json=reply)
        return httpx.Response(200, json={"drain": False})

    spawner = FakeSpawner()
    await run_agent(
        settings(tmp_path, stubs),
        host_env(),
        once=True,
        transport=httpx.MockTransport(answer),
        spawner=spawner,
        vram=lambda: VramReading(81_920, 40_000),
    )
    assert paths == ["/v1/hosts/register", "/v1/hosts/beat"]
    assert stubs.lines() == []
    assert BROKER_PROXY not in spawner.processes[0].spec.env
