"""The group rules of the broker: the claim, the refusal of a submit at a limit, the live service
settings in a beat, and two environments that share the rows."""

from __future__ import annotations

import logging
from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import timedelta
from typing import Any

import httpx
import pytest
from launchwright.gpu import HttpBrokerClient
from launchwright.gpu.broker import Broker, CallRequest, GpuCalls, ServiceTuning
from launchwright.gpu.broker.services import tokens
from launchwright.gpu.broker.services.call_groups import STATE_SECONDS
from launchwright.gpu.broker.services.wire import AGENT_VERSION_HEADER
from launchwright.gpu.services.affinity import group_affinity
from launchwright.gpu.services.sql_store import SqlFleetStore
from launchwright.gpu.services.store import HostRecord, MemoryFleetStore
from launchwright.gpu.settings import BrokerSettings
from launchwright.gpu.tables import gpu_tables
from launchwright.gpu.testing import FakeStorageUrls, broker_client
from launchwright.kernel import LaunchwrightError
from launchwright.queue import FakeQueueDriver, JobTable
from launchwright.storage import FakeStorageDriver, StorageManager
from sqlalchemy.ext.asyncio import create_async_engine

from ....support.fleet import Clock
from ....support.state import ENVIRONMENT, NOW, make_host, make_resolved, make_state

SERVICE = "text.chat"
#: A second group serves the kind of the group ``chat``.
SHARED_KIND: dict[str, dict[str, Any]] = {"video-chat": {"group": "video", "services": [SERVICE]}}
STOPPED = {"gpu.group.chat.mode": "stop", "gpu.group.chat.queued": "fail"}
OLD_ID = "0123456789ab"


@dataclass
class Desk:
    """A broker of one environment on a memory store, with no control process."""

    pools: Mapping[str, Any] = field(default_factory=lambda: SHARED_KIND)
    live: Mapping[str, Any] = field(default_factory=dict)
    environment: str = ENVIRONMENT
    shared: MemoryFleetStore | None = None

    def __post_init__(self) -> None:
        self.clock = Clock(NOW)
        self.store = MemoryFleetStore(environment=self.environment, shared=self.shared)
        self.queue = FakeQueueDriver()
        self.broker = Broker(
            self.store,
            self.queue,
            BrokerSettings(),
            storage=StorageManager({"default": "fake"}),
            clock=self.clock,
            plan=make_resolved(self.live, pools=self.pools).plan,
        )
        self.calls = GpuCalls(self.queue, self.broker.objects, groups=self.broker.call_groups)

    async def host(self, host_id: str, pool: str = "chat", **changes: Any) -> str:
        """Add a host and return its broker token."""
        minted = tokens.mint(host_id)
        await self.store.add_host(make_host(host_id, pool, token_digest=minted.digest, **changes))
        return minted.token

    async def row(self, host_id: str) -> HostRecord:
        found = await self.store.get_host(host_id)
        assert found is not None
        return found

    async def write(self, live: Mapping[str, Any] | None = None) -> None:
        """Write the state row as a pass at the time of the clock does."""
        resolved = make_resolved(self.live if live is None else live, pools=self.pools)
        state = make_state(resolved, await self.store.hosts(), self.clock())
        await self.store.write_state(self.clock(), state, "queue_jobs")

    async def submit(self, text: str, group: str | None = None) -> str:
        request = CallRequest(service=SERVICE, params={"text": text})
        submitted = await self.calls.submit(request, group=group)
        assert submitted.call_id is not None
        return submitted.call_id

    async def claimed(self, token: str) -> list[str]:
        return sorted(call.id for call in await self.broker.claim(token, None, 10))

    def client(self, token: str) -> HttpBrokerClient:
        return broker_client(self.broker, token, FakeStorageUrls(FakeStorageDriver()))


async def test_refuses_the_token_of_a_host_of_another_environment() -> None:
    one = Desk()
    two = Desk(environment="staging", shared=one.store)
    client = two.client(await one.host("a"))
    refused: list[object] = []
    for ask in (client.register, lambda: client.beat(0), client.claim):
        with pytest.raises(LaunchwrightError) as info:
            await ask()
        refused.append(info.value.context["status"])
    await client.close()
    assert refused == [401, 401, 401]
    assert (await one.row("a")).last_beat_at is None


async def old_host(desk: Desk, label: str) -> str:
    """Add a host row of before the environments, on the pool ``video-long``. Return its token."""
    minted = tokens.mint(OLD_ID)
    row = make_host(
        OLD_ID,
        "video-long",
        label=label,
        token_digest=minted.digest,
        services=("video.long",),
        group=None,
        card=None,
        gpus=None,
    )
    await MemoryFleetStore(shared=desk.store).add_host(row)
    return minted.token


async def refusal(desk: Desk, token: str) -> str:
    with pytest.raises(tokens.TokenRefused) as info:
        await desk.broker.beat(token, 0)
    return str(info.value.context["reason"])


@pytest.mark.parametrize("name", [f"{ENVIRONMENT}-video-long", "video-long"])
async def test_a_host_from_before_the_environments_joins_the_one_of_its_label(name: str) -> None:
    desk = Desk()
    token = await old_host(desk, f"lw-{name}-{OLD_ID}")
    job = await desk.queue.enqueue("video.long", {}, tenant_id=None)
    await desk.broker.beat(token, 0)
    row = await desk.row(OLD_ID)
    assert (row.environment, row.group, row.card, row.gpus) == (ENVIRONMENT, "video", "large", 2)
    assert await desk.claimed(token) == [job]
    await desk.broker.renew(token, job)
    await desk.broker.done(token, job, "video.long", 1.0)
    assert desk.queue.jobs[job].state == "succeeded"


async def test_an_old_host_with_the_label_of_another_environment_stays_refused() -> None:
    desk = Desk()
    token = await old_host(desk, f"lw-staging-video-long-{OLD_ID}")
    assert await refusal(desk, token) == f"unknown host in environment {ENVIRONMENT}"
    assert [host.id for host in await desk.store.unclaimed()] == [OLD_ID]


async def test_a_bad_secret_claims_no_old_host() -> None:
    desk = Desk()
    await old_host(desk, f"lw-{ENVIRONMENT}-video-long-{OLD_ID}")
    assert await refusal(desk, tokens.mint(OLD_ID).token) == "bad secret"
    assert [host.id for host in await desk.store.unclaimed()] == [OLD_ID]


async def test_a_label_with_no_environment_belongs_to_the_owner_of_the_job_table(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    desk = Desk()
    other = Desk(environment="staging", shared=desk.store)
    await other.write()
    table = JobTable("postgresql://db.test/app", "queue_jobs", "inbound", "effects", "pauses")
    monkeypatch.setattr(desk.queue, "job_table", lambda: table)
    token = await old_host(desk, f"lw-video-long-{OLD_ID}")
    assert await refusal(desk, token) == f"unknown host in environment {ENVIRONMENT}"
    await other.broker.beat(token, 0)
    assert (await other.row(OLD_ID)).environment == "staging"


async def test_a_refusal_says_that_the_store_of_the_broker_has_no_environment() -> None:
    desk = Desk()
    token = await desk.host("a")
    desk.broker.store = MemoryFleetStore(shared=desk.store)
    assert "environment=" in await refusal(desk, token)


@pytest.mark.parametrize(("environment", "warns"), [(None, True), (ENVIRONMENT, False)])
async def test_a_broker_warns_at_its_start_about_a_sql_store_with_no_environment(
    environment: str | None, warns: bool, caplog: pytest.LogCaptureFixture
) -> None:
    engine = create_async_engine("postgresql+psycopg://db.test/app")
    store = SqlFleetStore(engine, gpu_tables(), environment=environment)
    with caplog.at_level(logging.WARNING, "launchwright.gpu.broker"):
        Broker(store, FakeQueueDriver(), BrokerSettings())
    assert any("SqlFleetStore" in record.message for record in caplog.records) is warns


async def test_a_host_claims_the_jobs_of_its_group_and_those_without_one() -> None:
    desk = Desk()
    chat, video = await desk.host("a"), await desk.host("b", "video-chat", group="video")
    of_video, of_chat = await desk.submit("1", "video"), await desk.submit("2", "chat")
    assert desk.queue.jobs[of_video].job.affinity == group_affinity("video")
    assert await desk.claimed(chat) == [of_chat]
    free = await desk.submit("3")
    assert desk.queue.jobs[free].job.affinity is None
    assert await desk.claimed(video) == sorted([of_video, free])


async def test_a_pool_for_its_own_jobs_claims_no_job_without_a_group() -> None:
    desk = Desk({"video-chat": {**SHARED_KIND["video-chat"], "own-jobs-only": True}})
    chat, video = await desk.host("a"), await desk.host("b", "video-chat", group="video")
    free, of_video = await desk.submit("1"), await desk.submit("2", "video")
    assert await desk.claimed(video) == [of_video]
    assert await desk.claimed(chat) == [free]


async def test_a_host_row_without_a_group_claims_for_the_group_of_its_pool() -> None:
    desk = Desk()
    token = await desk.host("a", group=None)
    of_chat = await desk.submit("1", "chat")
    assert await desk.claimed(token) == [of_chat]


async def test_refuses_a_group_that_has_no_pool_for_the_service() -> None:
    desk = Desk(pools={})
    with pytest.raises(LaunchwrightError) as info:
        await desk.submit("1", "video")
    assert info.value.code == "gpu.group.no_pool"
    assert info.value.context == {"group": "video", "service": SERVICE}
    assert desk.queue.jobs == {}


async def test_refuses_a_group_without_a_source_of_the_group_rules() -> None:
    desk = Desk()
    desk.calls = GpuCalls(desk.queue, desk.broker.objects)
    with pytest.raises(LaunchwrightError) as info:
        await desk.submit("1", "chat")
    assert info.value.code == "gpu.call.groups"


async def test_a_host_that_a_limit_stops_claims_nothing_and_does_not_drain() -> None:
    desk = Desk()
    token = await desk.host("a", stop_at=NOW + timedelta(minutes=10))
    job = await desk.submit("1")
    assert await desk.claimed(token) == []
    assert (await desk.broker.beat(token, 1)).drain is False
    await desk.store.update_host("a", stop_at=None)
    assert await desk.claimed(token) == [job]


async def test_a_stop_during_the_claim_gives_the_job_back(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    desk = Desk()
    token = await desk.host("a")
    job = await desk.submit("1")
    claim = desk.queue.claim

    async def claim_then_stop(kinds: Any, owner: Any, lease: Any, limit: Any, **more: Any) -> Any:
        jobs = await claim(kinds, owner, lease, limit, **more)
        await desk.store.update_host("a", stop_at=NOW)
        return jobs

    with monkeypatch.context() as patch:
        patch.setattr(desk.queue, "claim", claim_then_stop)
        assert await desk.claimed(token) == []
    await desk.store.update_host("a", stop_at=None)
    assert await desk.claimed(token) == [job]


@pytest.mark.parametrize("group", ["chat", None])
async def test_refuses_a_submit_at_a_limit_for_a_group_that_fails_its_jobs(
    group: str | None,
) -> None:
    desk = Desk(live=STOPPED)
    await desk.write()
    with pytest.raises(LaunchwrightError) as info:
        await desk.submit("1", group)
    assert info.value.code == "gpu.limit.reached"
    assert info.value.context == {"level": "group", "name": "chat", "limit": "mode"}
    assert "group chat is on stop" in str(info.value)
    assert desk.queue.jobs == {}


async def test_refuses_a_submit_when_each_supplier_of_the_group_is_at_a_limit() -> None:
    stops = {f"gpu.supplier.{name}.mode": "stop" for name in ("vast", "runpod")}
    desk = Desk(live={"gpu.group.chat.queued": "fail", **stops})
    await desk.write()
    with pytest.raises(LaunchwrightError) as info:
        await desk.submit("1", "chat")
    assert info.value.code == "gpu.limit.reached"
    assert info.value.context == {"level": "supplier", "name": "vast", "limit": "mode"}


async def test_keeps_a_submit_at_a_limit_for_a_group_whose_jobs_wait() -> None:
    desk = Desk(live={**STOPPED, "gpu.group.chat.queued": "wait"})
    await desk.write()
    job = await desk.submit("1", "chat")
    assert list(desk.queue.jobs) == [job]


async def test_keeps_a_submit_at_a_limit_while_a_host_serves_the_group() -> None:
    desk = Desk(live=STOPPED)
    token = await desk.host("a")
    await desk.write()
    job = await desk.submit("1", "chat")
    assert await desk.claimed(token) == [job]


async def test_keeps_a_submit_when_the_state_is_missing_or_stale() -> None:
    desk = Desk(live=STOPPED)
    first = await desk.submit("1", "chat")
    await desk.write()
    desk.clock.advance(minutes=5)
    second = await desk.submit("2", "chat")
    assert list(desk.queue.jobs) == [first, second]


async def test_a_beat_answers_the_live_settings_of_the_services_of_the_host() -> None:
    desk = Desk()
    client = desk.client(await desk.host("a"))
    before = await client.beat(0)
    await desk.write(
        {"gpu.service.text-chat.copies": 2, "gpu.service.video-long.stall_seconds": 90.0}
    )
    desk.clock.advance(seconds=STATE_SECONDS)
    after = await client.beat(0)
    await client.close()
    assert before.services == {}
    assert after.services == {SERVICE: ServiceTuning(copies=2)}


async def test_reads_the_state_row_at_most_once_in_five_seconds() -> None:
    desk = Desk()
    token = await desk.host("a")
    await desk.write()
    await desk.broker.beat(token, 0)
    await desk.write({"gpu.service.text-chat.copies": 2})
    desk.clock.advance(seconds=STATE_SECONDS - 1)
    assert (await desk.broker.beat(token, 0)).services == {}
    desk.clock.advance(seconds=1)
    assert (await desk.broker.beat(token, 0)).services == {SERVICE: ServiceTuning(copies=2)}


async def test_stores_the_version_of_an_agent_and_clears_it_for_an_old_one() -> None:
    desk = Desk()
    token = await desk.host("a")
    client = desk.client(token)
    await client.beat(0)
    version = (await desk.row("a")).agent
    await client.close()
    assert version is not None
    await desk.broker.beat(token, 0)
    assert (await desk.row("a")).agent is None


async def test_the_client_names_its_version_in_a_header_and_not_in_the_body() -> None:
    """A broker of an older version refuses a beat body with an unknown field."""
    seen: list[httpx.Request] = []

    def answer(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json={"drain": False})

    client = HttpBrokerClient(
        "http://broker.test", tokens.mint("h1").token, transport=httpx.MockTransport(answer)
    )
    reply = await client.beat(0)
    await client.close()
    assert reply.services is None
    assert seen[0].headers[AGENT_VERSION_HEADER]
    assert seen[0].content == b'{"busy":0}'
