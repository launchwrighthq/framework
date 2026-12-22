"""The waiting jobs of a group at a limit, on the fake queue."""

from __future__ import annotations

from datetime import datetime

import pytest
from launchwright.gpu import group_affinity
from launchwright.gpu.placement import parse_plan
from launchwright.queue import FakeQueueDriver

from ....support.control import Node, make_node
from ....support.fleet import Clock
from ....support.groups import groups_plan


class QueueClock:
    """The test clock as the clock of the queue."""

    def __init__(self, clock: Clock) -> None:
        self.clock = clock

    def now(self) -> datetime:
        return self.clock()


async def stopped_video(queued: str) -> tuple[Node, FakeQueueDriver, list[str]]:
    """The group ``video`` on ``stop``, with a plain job, a grouped one and one of ``chat``."""
    clock = Clock()
    queue = FakeQueueDriver(QueueClock(clock))
    plan = parse_plan(groups_plan(groups={"video": {"mode": "stop", "queued": queued}}))
    n = make_node(clock, plan, queue=queue)
    jobs = [
        await queue.enqueue("video.long", {}, tenant_id=None),
        await queue.enqueue("video.long", {}, tenant_id=None, affinity=group_affinity("video")),
        await queue.enqueue("text.chat", {}, tenant_id=None),
    ]
    return n, queue, jobs


@pytest.mark.parametrize(
    ("queued", "states"),
    [("wait", ["queued", "queued", "queued"]), ("fail", ["dead", "dead", "queued"])],
)
async def test_the_group_chooses_what_its_waiting_jobs_do(queued: str, states: list[str]) -> None:
    n, queue, jobs = await stopped_video(queued)
    await n.run()
    assert [queue.jobs[job].state for job in jobs] == states
    if queued == "fail":
        error = queue.jobs[jobs[0]].job.last_error
        assert error == "gpu.limit.reached: group video is on stop"


async def test_a_job_that_a_live_machine_serves_stays() -> None:
    clock = Clock()
    queue = FakeQueueDriver(QueueClock(clock))
    plan = parse_plan(
        groups_plan(
            groups={"video": {"mode": "stop", "queued": "fail"}},
            pools={"chat": {"services": ["text.chat", "video.long"]}},
        )
    )
    n = make_node(clock, plan, queue=queue)
    await n.serve("chat")
    plain = await queue.enqueue("video.long", {}, tenant_id=None)
    grouped = await queue.enqueue(
        "video.long", {}, tenant_id=None, affinity=group_affinity("video")
    )
    await n.run()
    assert [queue.jobs[job].state for job in (plain, grouped)] == ["queued", "dead"]


@pytest.mark.parametrize(("queued", "state"), [("wait", "queued"), ("fail", "dead")])
async def test_a_used_up_supplier_limit_ends_the_jobs_of_a_group_with_no_other_supplier(
    queued: str, state: str
) -> None:
    clock = Clock()
    queue = FakeQueueDriver(QueueClock(clock))
    plan = parse_plan(
        groups_plan(
            groups={"video": {"suppliers": ["runpod"], "queued": queued}},
            suppliers={"runpod": {"daily": {"USD": 0}}},
        )
    )
    n = make_node(clock, plan, queue=queue)
    video = await queue.enqueue("video.long", {}, tenant_id=None)
    chat = await queue.enqueue("text.chat", {}, tenant_id=None)
    await n.run()
    assert (queue.jobs[video].state, queue.jobs[chat].state) == (state, "queued")
