"""A ``gpu`` broker on the fake queue and the fake store, one host that serves ``lora.train``,
and the GET and PUT of the fake presigned URLs."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import cast
from urllib.parse import parse_qs, urlsplit

from launchwright.gpu import HostRecord, MemoryFleetStore
from launchwright.gpu.broker import Broker, GpuCalls, mint
from launchwright.gpu.settings import BrokerSettings
from launchwright.lora import TRAIN_SERVICE, Dataset, DatasetImage, build_dataset, stage_dataset
from launchwright.lora.testing import PNG
from launchwright.queue import FakeQueueDriver
from launchwright.storage import FakeStorageDriver, StorageManager

HOST = "h1"


def staged_dataset(root: Path, store: FakeStorageDriver) -> Dataset:
    images = [DatasetImage(PNG + bytes([i]), f"picture {i}") for i in range(4)]
    data = build_dataset(images, "lwstyle", root / "control")
    stage_dataset(data, store, "weights")
    return data


def url_key(url: str, method: str) -> str:
    """The object key of a fake presigned URL. Fail for a URL of another method."""
    parts = urlsplit(url)
    assert parse_qs(parts.query)["X-Fake-Method"] == [method]
    return parts.path.removeprefix("/")


class FakeUrls:
    """``get`` and ``put`` on the fake store. ``gets`` and ``puts`` list the keys."""

    def __init__(self, store: FakeStorageDriver) -> None:
        self.store = store
        self.gets: list[str] = []
        self.puts: list[str] = []

    async def get(self, url: str) -> bytes:
        key = url_key(url, "GET")
        self.gets.append(key)
        body = self.store.get(key)
        assert body is not None
        return body

    async def put(self, url: str, path: Path) -> None:
        key = url_key(url, "PUT")
        self.puts.append(key)
        self.store.put(key, path.read_bytes())


@dataclass
class BrokerRig:
    broker: Broker
    queue: FakeQueueDriver
    storage: StorageManager
    store: FakeStorageDriver
    token: str

    @property
    def calls(self) -> GpuCalls:
        return GpuCalls(self.queue, self.broker.objects)


async def open_broker() -> BrokerRig:
    fleet = MemoryFleetStore()
    minted = mint(HOST)
    now = datetime.now(UTC)
    await fleet.add_host(
        HostRecord(
            id=HOST,
            label="lora host",
            pool="lora",
            shape="a100",
            provider="fake",
            trust="untrusted",
            price_minor=100,
            currency="USD",
            token_digest=minted.digest,
            services=(TRAIN_SERVICE,),
            created_at=now,
            state="running",
            registered_at=now,
        )
    )
    queue = FakeQueueDriver()
    storage = StorageManager({"default": "fake"})
    broker = Broker(fleet, queue, BrokerSettings(), storage=storage)
    store = cast(FakeStorageDriver, storage.driver())
    return BrokerRig(broker, queue, storage, store, minted.token)
