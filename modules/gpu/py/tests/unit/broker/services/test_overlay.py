"""The target code of a host: the pool variant of its trust level, the pass source read at
most once per interval, and the broker-signed overlay URL of an untrusted host."""

from __future__ import annotations

import asyncio
import io
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any, cast
from urllib.parse import urlsplit

import dishka
import httpx
import pytest
from dishka import Scope, provide
from launchwright.gpu import GpuModuleProvider
from launchwright.gpu.broker import Broker, CodeReport
from launchwright.gpu.fleet import BROKER_TOKEN, FakeGpuProvider
from launchwright.gpu.placement import PassSourceBinding, PassValues
from launchwright.gpu.settings import BrokerSettings
from launchwright.gpu_image import Overlay, code_tree, main, pack_overlay, publish_overlay
from launchwright.kernel import LaunchwrightError, make_container
from launchwright.queue import FakeQueueDriver, QueueProvider
from launchwright.storage import FakeStorageDriver, StorageProvider

from ....support.broker import CONFIG, SERVICE, Rig, open_rig
from ....support.fleet import Clock, fleet, plan

BASE = "0123456789ab"
CODE = "ba9876543210"
POOL_CODE = "aaaaaaaaaaaa"
UNTRUSTED_CODE = "bbbbbbbbbbbb"
NEXT_CODE = "cccccccccccc"
UNTRUSTED_BASE = "dddddddddddd"
TARGET = "gpu"
PREFIX = "gpu-overlays"


def variant_config(untrusted: dict[str, str]) -> dict[str, Any]:
    pool = {
        "shape": "a100",
        "services": [SERVICE, "speech.align"],
        "base": BASE,
        "code": POOL_CODE,
        "untrusted": untrusted,
    }
    gpu = {**CONFIG["gpu"], "plan": {**CONFIG["gpu"]["plan"], "pools": {"speech": pool}}}
    return {**CONFIG, "gpu": gpu}


VARIANT = variant_config({"code": UNTRUSTED_CODE})


@pytest.fixture
async def rig(request: pytest.FixtureRequest) -> AsyncIterator[Rig]:
    async with open_rig(getattr(request, "param", VARIANT)) as opened:
        yield opened


def report(base: str = BASE, code: str = CODE) -> dict[str, str]:
    return {"target": TARGET, "base": base, "code": code, "release": "1842-a1b2c3d"}


async def beat_code(rig: Rig, base: str = BASE, code: str = CODE) -> str | None:
    body = {"busy": 0, "code": report(base, code)}
    reply = await rig.http.post("/v1/hosts/beat", json=body, headers=rig.auth())
    assert reply.status_code == 200, reply.text
    return cast(str | None, reply.json()["code"])


async def test_a_trusted_host_gets_the_code_of_the_pool(rig: Rig) -> None:
    assert rig.host.trust == "trusted"
    assert await beat_code(rig) == POOL_CODE


async def test_an_untrusted_host_gets_the_code_of_the_untrusted_variant(rig: Rig) -> None:
    await rig.store.update_host(rig.host.id, trust="untrusted")
    assert await beat_code(rig) == UNTRUSTED_CODE
    assert await beat_code(rig, code=UNTRUSTED_CODE) is None


@pytest.mark.parametrize(
    "rig", [variant_config({"base": UNTRUSTED_BASE, "code": UNTRUSTED_CODE})], indirect=True
)
async def test_the_variant_base_decides_the_overlay_of_an_untrusted_host(rig: Rig) -> None:
    await rig.store.update_host(rig.host.id, trust="untrusted")
    assert await beat_code(rig) is None
    assert await beat_code(rig, base=UNTRUSTED_BASE) == UNTRUSTED_CODE


class Source:
    """A pass source that counts its reads. ``error`` makes the next read fail."""

    def __init__(self, values: PassValues | None = None) -> None:
        self.next = values or PassValues()
        self.error: Exception | None = None
        self.reads = 0

    async def values(self) -> PassValues:
        self.reads += 1
        if self.error is not None:
            raise self.error
        return self.next


async def pass_broker(source: Source, clock: Clock) -> tuple[Broker, str]:
    f = fleet(plan(pool={"base": BASE, "code": POOL_CODE}), clock)
    [host] = await f.rent("speech")
    token = cast(FakeGpuProvider, f.manager.driver("fake")).machines[host.machine_id or ""]
    broker = Broker(
        f.store,
        FakeQueueDriver(),
        BrokerSettings(),
        clock=clock,
        plan=f.plan,
        passes=source,
        pass_seconds=30.0,
    )
    return broker, token.env[BROKER_TOKEN]


async def beat(broker: Broker, token: str) -> str | None:
    running = CodeReport.model_validate(report())
    return (await broker.beat(token, 0, running)).code


async def test_the_broker_reads_the_pass_source_at_most_once_per_interval() -> None:
    clock = Clock()
    source = Source()
    broker, token = await pass_broker(source, clock)
    assert await beat(broker, token) == POOL_CODE
    assert await beat(broker, token) == POOL_CODE
    assert source.reads == 1
    source.next = PassValues(plan=plan(pool={"base": BASE, "code": NEXT_CODE}))
    clock.advance(seconds=29)
    assert await beat(broker, token) == POOL_CODE
    assert source.reads == 1
    clock.advance(seconds=1)
    assert await beat(broker, token) == NEXT_CODE
    assert source.reads == 2


async def test_a_source_error_keeps_the_last_plan_until_the_next_interval(
    caplog: pytest.LogCaptureFixture,
) -> None:
    clock = Clock()
    source = Source(PassValues(plan=plan(pool={"base": BASE, "code": NEXT_CODE})))
    broker, token = await pass_broker(source, clock)
    assert await beat(broker, token) == NEXT_CODE
    source.error = RuntimeError("the settings table is gone")
    clock.advance(seconds=30)
    assert await beat(broker, token) == NEXT_CODE
    assert await beat(broker, token) == NEXT_CODE
    assert source.reads == 2
    [record] = [r for r in caplog.records if r.getMessage() == "broker pass source failed"]
    assert getattr(record, "code", None) == "gpu.placement.pass_source"


class ProjectPasses(dishka.Provider):
    scope = Scope.APP

    def __init__(self, source: Source) -> None:
        super().__init__()
        self.source = source

    @provide
    def pass_source(self) -> PassSourceBinding:
        return PassSourceBinding(self.source)


async def test_the_container_broker_reads_the_source_that_a_project_binds() -> None:
    source = Source()
    config = {**CONFIG, "gpu": {**CONFIG["gpu"], "placement": {"intervalSeconds": 12}}}
    container = make_container(
        [QueueProvider(), StorageProvider(), GpuModuleProvider(), ProjectPasses(source)], config
    )
    broker = await container.get(Broker)
    await container.close()
    assert broker.passes is source
    assert broker.pass_seconds == 12


def publish(rig: Rig, code: str, data: bytes = b"tarball of the code") -> str:
    overlay = Overlay(data, TARGET, BASE, code, False, None, 1)
    return publish_overlay(rig.storage, PREFIX, overlay).key


def stored(storage: FakeStorageDriver, url: str) -> bytes | None:
    """The object that a presigned URL of the fake store names."""
    return storage.get(urlsplit(url).path.lstrip("/"))


async def overlay_url(rig: Rig, code: str, token: str | None = None) -> httpx.Response:
    params = {"code": code, "target": TARGET}
    return await rig.http.get("/v1/overlay", params=params, headers=rig.auth(token))


async def test_a_host_gets_a_presigned_url_of_the_overlay_of_its_target_code(rig: Rig) -> None:
    key = publish(rig, POOL_CODE)
    assert await beat_code(rig) == POOL_CODE
    reply = await overlay_url(rig, POOL_CODE)
    assert reply.status_code == 200, reply.text
    body = reply.json()
    assert body["key"] == key
    assert (body["target"], body["base"], body["code"]) == (TARGET, BASE, POOL_CODE)
    assert body["expires_in"] == 3600
    assert body["expires_at"] > 1_700_000_000
    assert stored(rig.storage, body["url"]) == b"tarball of the code"
    assert rig.token not in reply.text


async def test_an_untrusted_host_gets_the_overlay_of_its_variant_code(rig: Rig) -> None:
    publish(rig, UNTRUSTED_CODE)
    await rig.store.update_host(rig.host.id, trust="untrusted")
    await beat_code(rig)
    refused = await overlay_url(rig, POOL_CODE)
    assert refused.status_code == 409
    assert refused.json() == {"error": "gpu.overlay.code"}
    assert (await overlay_url(rig, UNTRUSTED_CODE)).json()["code"] == UNTRUSTED_CODE


async def test_refuses_a_code_that_is_not_the_target_code_of_the_host(rig: Rig) -> None:
    publish(rig, NEXT_CODE)
    await beat_code(rig)
    reply = await overlay_url(rig, NEXT_CODE)
    assert reply.status_code == 409
    assert reply.json() == {"error": "gpu.overlay.code"}


async def test_refuses_an_overlay_url_before_the_host_reports_its_base(rig: Rig) -> None:
    publish(rig, POOL_CODE)
    reply = await overlay_url(rig, POOL_CODE)
    assert reply.status_code == 409
    assert reply.json() == {"error": "gpu.overlay.code"}


async def test_an_unpublished_overlay_answers_404(rig: Rig) -> None:
    await beat_code(rig)
    reply = await overlay_url(rig, POOL_CODE)
    assert reply.status_code == 404
    assert reply.json() == {"error": "gpu.overlay.missing"}


async def test_an_overlay_url_needs_the_host_token(rig: Rig) -> None:
    publish(rig, POOL_CODE)
    await beat_code(rig)
    assert (await overlay_url(rig, POOL_CODE, token="lwb.x.y")).status_code == 401
    bad = await rig.http.get("/v1/overlay", params={"code": "nothex", "target": TARGET})
    assert bad.status_code == 422


async def test_the_broker_refuses_a_bad_code_in_the_service_too(rig: Rig) -> None:
    await beat_code(rig)
    with pytest.raises(LaunchwrightError) as info:
        await rig.broker.overlay_url(rig.token, NEXT_CODE, TARGET)
    assert info.value.code == "gpu.overlay.code"
    assert info.value.context == {"code": NEXT_CODE}


def write_tree(project: Path) -> None:
    package = project / "src" / "app"
    package.mkdir(parents=True)
    (package / "host.py").write_text("VALUE = 1\n", encoding="utf-8")


def routed(rig: Rig, loop: asyncio.AbstractEventLoop, seen: list[httpx.Request]) -> httpx.Client:
    """A sync client for ``lw-gpu``: broker requests go to the rig app on ``loop``, and store
    URLs read the fake store."""

    def handle(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        if request.url.host == "broker.test":
            call = rig.http.get(
                request.url.path, params=request.url.params, headers=dict(request.headers)
            )
            reply = asyncio.run_coroutine_threadsafe(call, loop).result()
            return httpx.Response(reply.status_code, content=reply.content)
        data = stored(rig.storage, str(request.url))
        return httpx.Response(404) if data is None else httpx.Response(200, content=data)

    return httpx.Client(transport=httpx.MockTransport(handle))


async def test_lw_gpu_update_takes_the_overlay_through_the_broker_with_no_store_key(
    rig: Rig, tmp_path: Path
) -> None:
    project = tmp_path / "project"
    write_tree(project)
    overlay = pack_overlay(
        project, code_tree(project, ["src"]), target=TARGET, base=BASE, code=POOL_CODE
    )
    publish_overlay(rig.storage, PREFIX, overlay)
    assert await beat_code(rig) == POOL_CODE
    host = tmp_path / "host"
    host.mkdir()
    (host / "image.json").write_text(f'{{"target": "{TARGET}", "base": "{BASE}"}}')
    config = tmp_path / "host.toml"
    config.write_text(
        '[gpu-image]\nrepository = "registry.invalid/acme/app"\n'
        f'[gpu-image.broker]\nurl = "http://broker.test"\ntoken = "{rig.token}"\n',
        encoding="utf-8",
    )
    assert "storage" not in config.read_text(encoding="utf-8")
    seen: list[httpx.Request] = []
    out = io.StringIO()
    argv = ["--config", str(config), "update", "--host", "--host-root", str(host)]
    with routed(rig, asyncio.get_running_loop(), seen) as http:
        code = await asyncio.to_thread(
            main, [*argv, "--code", POOL_CODE], out=out, http=http
        )
    assert code == 0, out.getvalue()
    assert out.getvalue() == f"confirmed {POOL_CODE}\n"
    assert (host / "current").readlink() == Path(f"releases/{POOL_CODE}")
    [ask, download] = seen
    assert ask.headers["authorization"] == f"Bearer {rig.token}"
    assert "authorization" not in download.headers
