"""``lw-gpu update --host`` through the broker: a host with no ``[storage]`` table asks the
broker for a presigned URL of its overlay and downloads the overlay with it."""

from __future__ import annotations

import io
import json
from pathlib import Path

import httpx
import pytest
from launchwright.gpu_image import BrokerOverlays, GpuImageSettings, main, read_pointer
from launchwright.gpu_image.commands import gpu_command
from launchwright.kernel import LaunchwrightError
from launchwright.storage import FakeStorageDriver

from ...support.overlay import C1, C2, B, overlay_ref

BROKER = "https://broker.invalid"
TOKEN = "lwb.host-1.secret"
PREFIX = "gpu-overlays"


class FakeBroker:
    """``GET /v1/overlay`` over a fake store: it signs the overlay of ``target_code`` only."""

    def __init__(self, storage: FakeStorageDriver, target_code: str) -> None:
        self.storage = storage
        self.target_code = target_code
        self.seen: list[httpx.Request] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.seen.append(request)
        if request.url.host == "fake-storage.invalid":
            data = self.storage.get(request.url.path.lstrip("/"))
            return httpx.Response(404) if data is None else httpx.Response(200, content=data)
        if request.headers.get("authorization") != f"Bearer {TOKEN}":
            return httpx.Response(401, json={"error": "unauthorized"})
        code = request.url.params["code"]
        if code != self.target_code:
            return httpx.Response(409, json={"error": "gpu.overlay.code"})
        ref = read_pointer(self.storage, PREFIX, request.url.params["target"], B)
        if ref is None or ref.code != code:
            return httpx.Response(404, json={"error": "gpu.overlay.missing"})
        url = self.storage.presign(ref.key, method="GET", expires_in=3600)
        body = {**json.loads(ref.to_json()), "url": url, "expires_in": 3600}
        return httpx.Response(200, json={**body, "expires_at": 1_900_000_000})


def client(broker: FakeBroker) -> httpx.Client:
    return httpx.Client(transport=httpx.MockTransport(broker))


def host_config(tmp_path: Path, token: str = TOKEN) -> Path:
    path = tmp_path / "host.toml"
    path.write_text(
        '[gpu-image]\nrepository = "registry.invalid/acme/app"\n'
        f'[gpu-image.broker]\nurl = "{BROKER}"\ntoken = "{token}"\n',
        encoding="utf-8",
    )
    return path


def host_root(tmp_path: Path) -> Path:
    root = tmp_path / "host"
    root.mkdir()
    (root / "image.json").write_text(f'{{"target": "gpu", "base": "{B}"}}', encoding="utf-8")
    return root


def update(cfg: Path, root: Path, http: httpx.Client, *extra: str) -> tuple[int, str]:
    out = io.StringIO()
    argv = ["--config", str(cfg), "update", "--host", "--host-root", str(root), *extra]
    return main(argv, out=out, http=http), out.getvalue()


@pytest.fixture
def no_store(monkeypatch: pytest.MonkeyPatch) -> None:
    """Fail the test when the command builds a storage manager."""

    def refuse(*args: object) -> None:
        raise AssertionError("the host built a storage manager")

    monkeypatch.setattr(gpu_command, "StorageManager", refuse)


@pytest.mark.usefixtures("no_store")
def test_update_takes_the_overlay_through_the_broker(project: Path, tmp_path: Path) -> None:
    ref, storage = overlay_ref(project, C1)
    broker = FakeBroker(storage, C1)
    cfg = host_config(tmp_path)
    assert "storage" not in cfg.read_text(encoding="utf-8")
    root = host_root(tmp_path)
    with client(broker) as http:
        code, out = update(cfg, root, http, "--code", C1)
    assert code == 0, out
    assert out == f"confirmed {C1}\n"
    assert (root / "current").readlink() == Path(f"releases/{C1}")
    ask, download = broker.seen
    assert ask.url.params["code"] == C1
    assert ask.url.params["target"] == "gpu"
    assert download.url.path == f"/{ref.key}"
    assert "authorization" not in download.headers


@pytest.mark.usefixtures("no_store")
def test_update_reads_the_code_that_the_agent_names(
    project: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _, storage = overlay_ref(project, C1)
    monkeypatch.setenv("LW_TARGET_CODE", C1)
    with client(FakeBroker(storage, C1)) as http:
        code, out = update(host_config(tmp_path), host_root(tmp_path), http)
    assert (code, out) == (0, f"confirmed {C1}\n")


@pytest.mark.usefixtures("no_store")
def test_update_through_the_broker_needs_a_code(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.delenv("LW_TARGET_CODE", raising=False)
    with client(FakeBroker(FakeStorageDriver(), C1)) as http:
        code, _ = update(host_config(tmp_path), host_root(tmp_path), http)
    assert code == 2
    assert "error gpu-image.update.code" in capsys.readouterr().err


@pytest.mark.usefixtures("no_store")
def test_a_code_that_the_broker_refuses_exits_1(
    project: Path, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    _, storage = overlay_ref(project, C2)
    root = host_root(tmp_path)
    with client(FakeBroker(storage, C1)) as http:
        code, _ = update(host_config(tmp_path), root, http, "--code", C2)
    assert code == 1
    assert "error gpu-image.overlay.code" in capsys.readouterr().err
    assert not (root / "current").exists()


@pytest.mark.parametrize(
    ("status", "error"),
    [
        (401, "gpu-image.broker.denied"),
        (404, "gpu-image.overlay.missing"),
        (500, "gpu-image.broker.reply"),
    ],
)
def test_a_broker_refusal_names_no_url_and_no_token(status: int, error: str) -> None:
    def answer(request: httpx.Request) -> httpx.Response:
        return httpx.Response(status, json={"error": "x"})

    overlays = BrokerOverlays(
        BROKER, TOKEN, http=httpx.Client(transport=httpx.MockTransport(answer))
    )
    with pytest.raises(LaunchwrightError) as info:
        overlays.resolve("gpu", B, C1)
    assert info.value.code == error
    assert TOKEN not in str(info.value)
    assert BROKER not in str(info.value)


@pytest.mark.usefixtures("no_store")
def test_a_broker_that_fails_refuses_the_update(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    def broken(request: httpx.Request) -> httpx.Response:
        return httpx.Response(500, json={"error": "internal"})

    with httpx.Client(transport=httpx.MockTransport(broken)) as http:
        code, _ = update(host_config(tmp_path), host_root(tmp_path), http, "--code", C1)
    assert code == 1
    assert "error gpu-image.broker.reply" in capsys.readouterr().err


def test_a_failed_download_is_a_missing_overlay(project: Path) -> None:
    ref, storage = overlay_ref(project, C1)
    broker = FakeBroker(storage, C1)
    overlays = BrokerOverlays(BROKER, TOKEN, http=client(broker))
    signed = overlays.resolve("gpu", B, C1)
    assert signed.ref == ref
    storage.delete(ref.key)
    with pytest.raises(LaunchwrightError) as info:
        overlays.download(signed)
    assert info.value.code == "gpu-image.overlay.missing"
    assert "fake-storage" not in str(info.value)


def test_a_host_with_a_storage_table_keeps_the_storage_path(
    project: Path, tmp_path: Path
) -> None:
    store = tmp_path / "store"
    cfg = tmp_path / "both.toml"
    cfg.write_text(
        f'[storage]\ndefault = "local"\n[storage.drivers.local]\nroot = "{store}"\n'
        '[gpu-image]\nrepository = "registry.invalid/acme/app"\n'
        f'[gpu-image.broker]\nurl = "{BROKER}"\ntoken = "{TOKEN}"\n',
        encoding="utf-8",
    )
    out = io.StringIO()
    code = main(["--config", str(cfg), "--root", str(project), "update", "gpu-trusted"], out=out)
    assert code == 0, out.getvalue()
    assert len(list((store / PREFIX / "gpu-trusted").rglob("target.json"))) == 1


def both_config(tmp_path: Path, broker_table: str) -> Path:
    """A config with a ``[storage]`` table that names no driver config, and a broker table."""
    cfg = tmp_path / "both.toml"
    cfg.write_text(
        '[storage]\ndefault = "s3"\n'
        '[gpu-image]\nrepository = "registry.invalid/acme/app"\n'
        f"[gpu-image.broker]\n{broker_table}",
        encoding="utf-8",
    )
    return cfg


@pytest.mark.usefixtures("no_store")
def test_update_with_use_always_takes_the_broker_beside_a_storage_table(
    project: Path, tmp_path: Path
) -> None:
    _, storage = overlay_ref(project, C1)
    broker = FakeBroker(storage, C1)
    cfg = both_config(
        tmp_path,
        'url = { env = "LW_BROKER_URL" }\ntoken = { env = "LW_BROKER_TOKEN" }\nuse = "always"\n',
    )
    root = host_root(tmp_path)
    out = io.StringIO()
    argv = ["--config", str(cfg), "update", "--host", "--host-root", str(root), "--code", C1]
    env = {"LW_BROKER_URL": BROKER, "LW_BROKER_TOKEN": TOKEN}
    with client(broker) as http:
        code = main(argv, out=out, http=http, env=env)
    assert (code, out.getvalue()) == (0, f"confirmed {C1}\n")
    assert broker.seen[0].url.host == "broker.invalid"
    assert broker.seen[0].headers["authorization"] == f"Bearer {TOKEN}"


@pytest.mark.usefixtures("no_store")
def test_update_names_only_the_key_of_a_broker_url_that_is_not_set(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    cfg = both_config(
        tmp_path, f'url = {{ env = "LW_BROKER_URL" }}\ntoken = "{TOKEN}"\nuse = "always"\n'
    )
    root = host_root(tmp_path)
    argv = ["--config", str(cfg), "update", "--host", "--host-root", str(root), "--code", C1]
    assert main(argv, out=io.StringIO(), env={}) == 2
    err = capsys.readouterr().err
    assert "error gpu-image.broker.url: the variable LW_BROKER_URL" in err
    assert TOKEN not in err


def test_the_broker_token_stays_out_of_the_settings_repr() -> None:
    settings = GpuImageSettings.model_validate(
        {"repository": "registry.invalid/acme/app", "broker": {"url": BROKER, "token": TOKEN}}
    )
    assert TOKEN not in repr(settings)
