"""The ``queue`` section that the provider fills from section ``db``."""

from launchwright.kernel import Settings
from launchwright.queue import JobTable, PostgresQueueDriver, QueueManager, RabbitMqQueueDriver
from launchwright.queue.provider import queue_settings

DB = {"url": "postgresql://u:p@db/app", "tables": {"queue": {"jobs": "work", "inbound": "seen"}}}


def test_gives_a_second_rabbitmq_entry_its_table_names_and_lanes() -> None:
    queue = {
        "default": "jobs",
        "lanes": {"gpu": ["gpu.*"]},
        "drivers": {
            "jobs": {"driver": "rabbitmq", "url": "amqp://broker"},
            "media": {"driver": "rabbitmq", "url": "amqp://media", "lanes": {"video": ["video.*"]}},
        },
    }
    manager = QueueManager(queue_settings(Settings({"db": DB, "queue": queue})))
    jobs, media = manager.driver("jobs"), manager.driver("media")
    assert isinstance(jobs, RabbitMqQueueDriver)
    assert isinstance(media, RabbitMqQueueDriver)
    table = JobTable("postgresql://u:p@db/app", "work", "seen", "queue_effects", "queue_pauses")
    assert (jobs.job_table(), media.job_table()) == (table, table)
    assert (jobs.lanes().lane_of("gpu.run"), media.lanes().lane_of("video.cut")) == (
        "gpu",
        "video",
    )


def test_gives_the_postgres_driver_its_job_table() -> None:
    built = QueueManager(queue_settings(Settings({"db": DB}))).driver("postgres")
    assert isinstance(built, PostgresQueueDriver)
    assert built.job_table() == JobTable(
        "postgresql://u:p@db/app", "work", "seen", "queue_effects", "queue_pauses"
    )
