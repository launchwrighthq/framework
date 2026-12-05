"""``lw-gpu-broker``: the broker app of a config file, served on a port of the loopback."""

from __future__ import annotations

import io
import json
from pathlib import Path

import httpx
from fastapi import FastAPI
from launchwright.gpu.commands.broker_command import main, server_config

CONFIG = {
    "queue": {"default": "fake"},
    "storage": {"default": "fake"},
    "gpu": {"store": "memory", "fleet": {"default": "fake", "drivers": {"fake": {}}}},
}


class FakeServe:
    """A serve call that asks the health route of the app in process."""

    def __init__(self) -> None:
        self.bound: list[tuple[str, int]] = []
        self.health: list[int] = []

    async def __call__(self, app: FastAPI, host: str, port: int) -> None:
        self.bound.append((host, port))
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://broker") as client:
            self.health.append((await client.get("/healthz")).status_code)


def config(tmp_path: Path) -> str:
    path = tmp_path / "lw-config.json"
    path.write_text(json.dumps(CONFIG), encoding="utf-8")
    return str(path)


def test_serves_the_broker_app_on_the_loopback_by_default(tmp_path: Path) -> None:
    serve = FakeServe()
    assert main(["--config", config(tmp_path), "--port", "4104"], io.StringIO(), serve=serve) == 0
    assert serve.bound == [("127.0.0.1", 4104)]
    assert serve.health == [200]


def test_binds_the_host_that_host_names(tmp_path: Path) -> None:
    serve = FakeServe()
    argv = ["--config", config(tmp_path), "--port", "4104", "--host", "0.0.0.0"]
    assert main(argv, io.StringIO(), serve=serve) == 0
    assert serve.bound == [("0.0.0.0", 4104)]


def test_a_bad_config_exits_2_and_serves_nothing(tmp_path: Path) -> None:
    serve, err = FakeServe(), io.StringIO()
    assert main(["--config", str(tmp_path / "missing.json"), "--port", "1"], err, serve=serve) == 2
    assert serve.bound == []
    assert "cannot read config" in err.getvalue()


def test_gives_uvicorn_the_host_and_the_port() -> None:
    app = FastAPI()
    server = server_config(app, "127.0.0.1", 4104)
    assert (server.app, server.host, server.port) == (app, "127.0.0.1", 4104)
