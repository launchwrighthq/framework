"""The ``bullmq`` driver without Redis and without a database: its config, its boot from section
``queue``, and the wake queue of each lane."""

import logging
from collections.abc import Iterator

import pytest
from launchwright.kernel import BootError, LaunchwrightError, Settings
from launchwright.queue import (
    BullMqConfig,
    BullMqQueueDriver,
    FakeQueueDriver,
    JobTable,
    QueueManager,
    enqueue_sync,
)
from launchwright.queue.drivers.queue.bullmq import WakePublisher, wake_queue
from launchwright.queue.drivers.queue.contract import Wake
from launchwright.queue.provider import queue_settings
from launchwright.testing import FakeClock
from pydantic import ValidationError
from sqlalchemy.orm import Session

# Port 9 is the discard port: nothing in these tests may reach a Redis server or a database.
URL = "redis://127.0.0.1:9/0"
DB_URL = "postgresql://u:p@127.0.0.1:9/app"
DB = {"url": DB_URL, "tables": {"queue": {"jobs": "work", "inbound": "seen"}}}
KIND = "media.transcribe"


def test_reads_the_config_keys_with_their_defaults() -> None:
    found = BullMqConfig.model_validate({"url": URL, "dbUrl": DB_URL})
    assert found == BullMqConfig(
        url=URL,
        db_url=DB_URL,
        table="queue_jobs",
        inbound_table="queue_inbound",
        effects_table="queue_effects",
        pauses_table="queue_pauses",
        prefix="lw",
        stalled_interval_ms=5_000,
        lanes={},
        default_lane="default",
        poll_only=[],
        poll_slice_ms=100,
        wake_lock_ms=30_000,
        max_stalls=1,
        connect_timeout_ms=5_000,
    )


def test_reads_the_camel_case_keys_of_the_shared_config() -> None:
    given = BullMqConfig.model_validate(
        {
            "url": URL,
            "dbUrl": DB_URL,
            "prefix": "app",
            "stalledIntervalMs": 250,
            "pollOnly": ["gpu.*"],
            "pollSliceMs": 20,
            "defaultLane": "main",
            "inboundTable": "seen",
            "wakeLockMs": 9_000,
            "maxStalls": 3,
            "connectTimeoutMs": 700,
        }
    )
    assert (given.prefix, given.stalled_interval_ms, given.poll_only, given.poll_slice_ms) == (
        "app",
        250,
        ["gpu.*"],
        20,
    )
    assert (given.default_lane, given.inbound_table) == ("main", "seen")
    assert (given.wake_lock_ms, given.max_stalls, given.connect_timeout_ms) == (9_000, 3, 700)


def test_refuses_a_config_key_that_the_driver_does_not_have() -> None:
    with pytest.raises(ValidationError):
        BullMqConfig.model_validate({"url": URL, "dbUrl": DB_URL, "lockMs": 5})


def test_boots_from_section_queue_with_the_database_and_lanes_of_the_project() -> None:
    queue = {
        "default": "bullmq",
        "lanes": {"gpu": ["gpu.*"]},
        "drivers": {"bullmq": {"url": URL}},
    }
    manager = QueueManager(queue_settings(Settings({"db": DB, "queue": queue})))
    manager.check_drivers()
    built = manager.driver()
    assert isinstance(built, BullMqQueueDriver)
    assert (built.name, built.bullmq.url) == ("bullmq", URL)
    assert built.job_table() == JobTable(DB_URL, "work", "seen", "queue_effects", "queue_pauses")
    assert (built.lanes().lane_of("gpu.run"), built.lanes().lane_of(KIND)) == ("gpu", "default")
    capabilities = ("delay", "priority", "deadLetter", "dedupe", "wait", "notify")
    assert [c for c in capabilities if built.supports(c)] == list(capabilities)


def test_gives_a_second_bullmq_entry_its_own_lanes() -> None:
    queue = {
        "default": "jobs",
        "lanes": {"gpu": ["gpu.*"]},
        "drivers": {
            "jobs": {"driver": "bullmq", "url": URL},
            "media": {"driver": "bullmq", "url": URL, "lanes": {"video": ["video.*"]}},
        },
    }
    manager = QueueManager(queue_settings(Settings({"db": DB, "queue": queue})))
    jobs, media = manager.driver("jobs"), manager.driver("media")
    assert isinstance(jobs, BullMqQueueDriver)
    assert isinstance(media, BullMqQueueDriver)
    assert jobs.job_table() == media.job_table()
    assert (jobs.lanes().lane_of("gpu.run"), media.lanes().lane_of("video.cut")) == (
        "gpu",
        "video",
    )


def test_fails_the_boot_without_a_redis_url() -> None:
    queue = {"default": "bullmq", "drivers": {"bullmq": {"prefix": "lw"}}}
    with pytest.raises(BootError) as caught:
        QueueManager(queue_settings(Settings({"db": DB, "queue": queue}))).check_drivers()
    assert caught.value.key == "queue.drivers.bullmq.url"


def test_fails_the_boot_without_a_database_url() -> None:
    queue = {"default": "bullmq", "drivers": {"bullmq": {"url": URL}}}
    with pytest.raises(BootError) as caught:
        QueueManager(queue_settings(Settings({"queue": queue}))).check_drivers()
    assert caught.value.key == "queue.drivers.bullmq.dbUrl"


def test_names_the_wake_queue_of_a_lane() -> None:
    assert (wake_queue("default"), wake_queue("task-api")) == ("wake-default", "wake-task-api")


def test_refuses_a_lane_name_with_a_colon() -> None:
    with pytest.raises(LaunchwrightError) as caught:
        BullMqQueueDriver({"url": URL, "dbUrl": DB_URL, "lanes": {"gpu:fast": ["gpu.*"]}})
    assert (caught.value.code, caught.value.context) == ("queue.bullmq.lane", {"lane": "gpu:fast"})


def test_refuses_a_poll_only_pattern_with_a_payload_rule() -> None:
    with pytest.raises(LaunchwrightError) as caught:
        BullMqQueueDriver({"url": URL, "dbUrl": DB_URL, "pollOnly": ["gpu.*[binding=api]"]})
    assert caught.value.code == "queue.lane.pattern"
    assert caught.value.context["pattern"] == "gpu.*[binding=api]"


def test_keeps_the_kind_patterns_of_poll_only() -> None:
    built = BullMqQueueDriver({"url": URL, "dbUrl": DB_URL, "pollOnly": ["gpu.*", "mail.send"]})
    assert built.poll_only == ("gpu.*", "mail.send")


def test_refuses_an_enqueue_in_the_callers_transaction_without_job_rows() -> None:
    driver = FakeQueueDriver()
    with Session() as session, pytest.raises(LaunchwrightError) as caught:
        enqueue_sync(session, KIND, {}, driver=driver)
    assert (caught.value.code, caught.value.context) == (
        "queue.capability",
        {"driver": "fake", "capability": "transactional"},
    )


async def test_refuses_a_blocking_wake_on_a_thread_that_runs_an_event_loop() -> None:
    driver = BullMqQueueDriver({"url": URL, "dbUrl": DB_URL})
    with pytest.raises(LaunchwrightError) as caught:
        driver.publish_wake(Wake(KIND, "j1", 0))
    assert (caught.value.code, caught.value.context) == ("queue.bullmq.loop", {"id": "j1"})


def test_logs_a_send_error_that_is_no_outage_as_an_error_with_its_stack(
    caplog: pytest.LogCaptureFixture,
) -> None:
    # redis-py refuses a URL with an unknown scheme with ValueError before any connect.
    driver = BullMqQueueDriver({"url": "nope://127.0.0.1:9/0", "dbUrl": DB_URL})
    driver.publish_wake(Wake(KIND, "j1", 0))
    driver.publish_wake(Wake(KIND, "j2", 0))
    errors = [r for r in caplog.records if r.levelno == logging.ERROR]
    assert [r.getMessage().split(":")[0] for r in errors] == [
        "queue.bullmq.publish_error id=j1",
        "queue.bullmq.publish_error id=j2",
    ]
    assert all(r.exc_info is not None and r.exc_info[0] is ValueError for r in errors)


@pytest.fixture
def publisher(clock: FakeClock) -> Iterator[WakePublisher]:
    found = WakePublisher(BullMqConfig.model_validate({"url": URL, "dbUrl": DB_URL}), clock)
    yield found
    found.close()


def test_pauses_the_sends_after_an_outage_and_not_after_a_defect(publisher: WakePublisher) -> None:
    async def fails(error: Exception) -> None:
        raise error

    async def passes() -> None:
        return None

    with pytest.raises(TypeError):
        publisher.run(lambda _: fails(TypeError("bad option")))
    publisher.run(lambda _: passes())
    with pytest.raises(OSError, match="no route"):
        publisher.run(lambda _: fails(OSError("no route")))
    with pytest.raises(LaunchwrightError) as caught:
        publisher.run(lambda _: passes())
    assert caught.value.code == "queue.bullmq.down"
