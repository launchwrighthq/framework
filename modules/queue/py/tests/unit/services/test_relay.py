"""The ``queue.outbox_relay`` job definition, without a database."""

from __future__ import annotations

from launchwright.queue import OUTBOX_RELAY, Outbox, relay_job


def test_gives_the_relay_job_one_attempt_in_both_forms() -> None:
    outbox = Outbox("postgresql://unused")
    jobs = [relay_job(outbox), relay_job(outbox, sync=True)]
    assert [(j.kind, j.max_attempts, j.is_async) for j in jobs] == [
        (OUTBOX_RELAY, 1, True),
        (OUTBOX_RELAY, 1, False),
    ]
