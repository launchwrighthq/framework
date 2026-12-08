"""The ``bullmq`` driver without Redis: its config, its boot from section ``queue``, and the
enqueue options that it refuses before any Redis call."""

import pytest
from launchwright.kernel import BootError, LaunchwrightError, Settings
from launchwright.queue import (
    BullMqConfig,
    BullMqQueueDriver,
    FakeQueueDriver,
    QueueManager,
    enqueue_sync,
)
from launchwright.queue.provider import queue_settings
from pydantic import ValidationError
from sqlalchemy.orm import Session

# Port 9 is the discard port: nothing in these tests may reach a Redis server.
URL = "redis://127.0.0.1:9/0"
KIND = "media.transcribe"


def test_reads_the_config_keys_of_ts_with_their_defaults() -> None:
    assert BullMqConfig.model_validate({"url": URL}) == BullMqConfig(
        url=URL, prefix="lw", stalled_interval_ms=5_000
    )
    given = BullMqConfig.model_validate({"url": URL, "prefix": "app", "stalledIntervalMs": 250})
    assert (given.prefix, given.stalled_interval_ms) == ("app", 250)


def test_refuses_a_config_key_that_ts_does_not_have() -> None:
    with pytest.raises(ValidationError):
        BullMqConfig.model_validate({"url": URL, "lockMs": 5})


def test_boots_from_section_queue_with_default_bullmq() -> None:
    queue = {"default": "bullmq", "drivers": {"bullmq": {"url": URL}}}
    manager = QueueManager(queue_settings(Settings({"queue": queue})))
    manager.check_drivers()
    built = manager.driver()
    assert isinstance(built, BullMqQueueDriver)
    assert (built.name, built.config.url) == ("bullmq", URL)
    assert [c for c in ("delay", "priority", "deadLetter", "dedupe") if built.supports(c)] == [
        "delay",
        "priority",
        "deadLetter",
        "dedupe",
    ]
    assert not any(built.supports(c) for c in ("wait", "notify", "exactlyOnceWindow"))


def test_fails_the_boot_without_a_redis_url() -> None:
    queue = {"default": "bullmq", "drivers": {"bullmq": {"prefix": "lw"}}}
    with pytest.raises(BootError) as caught:
        QueueManager(queue_settings(Settings({"queue": queue}))).check_drivers()
    assert caught.value.key == "queue.drivers.bullmq.url"


async def test_refuses_an_enqueue_with_an_affinity() -> None:
    driver = BullMqQueueDriver({"url": URL})
    with pytest.raises(LaunchwrightError) as caught:
        await driver.enqueue(KIND, {}, tenant_id=None, affinity="gpu-1")
    assert (caught.value.code, caught.value.context["capability"]) == (
        "queue.capability",
        "affinity",
    )


async def test_refuses_an_enqueue_with_a_notify_event() -> None:
    driver = BullMqQueueDriver({"url": URL})
    with pytest.raises(LaunchwrightError) as caught:
        await driver.enqueue(KIND, {}, tenant_id=None, notify="call.done:1")
    assert (caught.value.code, caught.value.context["capability"]) == (
        "queue.capability",
        "notify",
    )


async def test_claims_nothing_for_a_claim_with_an_affinity() -> None:
    driver = BullMqQueueDriver({"url": URL})
    assert await driver.claim([KIND], "w1", 5_000, 10, affinity=["gpu-1"]) == []


@pytest.mark.parametrize("driver", [BullMqQueueDriver({"url": URL}), FakeQueueDriver()])
def test_refuses_an_enqueue_in_the_callers_transaction_without_job_rows(
    driver: BullMqQueueDriver | FakeQueueDriver,
) -> None:
    with Session() as session, pytest.raises(LaunchwrightError) as caught:
        enqueue_sync(session, KIND, {}, driver=driver)
    assert (caught.value.code, caught.value.context) == (
        "queue.capability",
        {"driver": driver.name, "capability": "transactional"},
    )
