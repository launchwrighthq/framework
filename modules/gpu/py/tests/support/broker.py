"""The broker rig: a container with the fake queue, the fake store and one rented host, and an
HTTP client on the broker app."""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import dataclass
from typing import Any, cast

import httpx
from dishka import AsyncContainer
from launchwright.gpu import Fleet, GpuModuleProvider, create_broker_app
from launchwright.gpu.broker import Broker
from launchwright.gpu.fleet import BROKER_TOKEN, FakeGpuProvider
from launchwright.gpu.services.store import FleetStore, HostRecord
from launchwright.kernel import make_container
from launchwright.queue import FakeQueueDriver, QueueManager, QueueProvider
from launchwright.storage import FakeStorageDriver, StorageManager, StorageProvider

from .fleet import BROKER, IMAGE

SERVICE = "speech.transcribe"

CONFIG: dict[str, Any] = {
    "queue": {"default": "fake"},
    "storage": {"default": "fake"},
    "gpu": {
        "store": "memory",
        "fleet": {"default": "fake", "drivers": {"fake": {}}, "brokerUrl": BROKER},
        "broker": {"leaseMs": 30_000, "retrySeconds": 60},
        "plan": {
            "shapes": {"a100": {"vramGb": 80, "maxPriceMinor": 250, "image": IMAGE}},
            "pools": {"speech": {"shape": "a100", "services": [SERVICE, "speech.align"]}},
        },
    },
}


@dataclass
class Rig:
    container: AsyncContainer
    http: httpx.AsyncClient
    host: HostRecord
    token: str
    queue: FakeQueueDriver
    store: FleetStore
    storage: FakeStorageDriver
    broker: Broker

    def auth(self, token: str | None = None) -> dict[str, str]:
        return {"Authorization": f"Bearer {token or self.token}"}


@asynccontextmanager
async def open_rig(config: dict[str, Any] = CONFIG) -> AsyncIterator[Rig]:
    container = make_container([QueueProvider(), StorageProvider(), GpuModuleProvider()], config)
    fleet = await container.get(Fleet)
    [host] = await fleet.rent("speech")
    driver = cast(FakeGpuProvider, fleet.manager.driver("fake"))
    token = driver.machines[host.machine_id or ""].env[BROKER_TOKEN]
    queue = cast(FakeQueueDriver, (await container.get(QueueManager)).driver())
    storage = cast(FakeStorageDriver, (await container.get(StorageManager)).driver())
    broker = await container.get(Broker)
    app = create_broker_app(container)
    try:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://broker.test"
        ) as http:
            yield Rig(container, http, host, token, queue, fleet.store, storage, broker)
    finally:
        await container.close()
