"""``QueueManager`` with kind contracts: the dispatch of a ``remote_job`` and the worker boot."""

import json
from pathlib import Path
from typing import Any

import pytest
from launchwright.kernel import BootError, LaunchwrightError
from launchwright.queue import KINDS_DIR, FakeQueueDriver, JobContext, QueueManager, job, remote_job

PAYLOAD: dict[str, Any] = {
    "type": "object",
    "required": ["videoId"],
    "properties": {"videoId": {"type": "string"}},
    "additionalProperties": False,
}


def kinds_project(root: Path, kind: str, owner: str, apps: list[str]) -> Path:
    """A project root with one kind contract and ``contracts/apps.json`` that holds ``apps``."""
    (root / KINDS_DIR).mkdir(parents=True)
    contract = {"kind": kind, "owner": owner, "payload": PAYLOAD}
    (root / KINDS_DIR / f"{kind}.json").write_text(json.dumps(contract))
    entries = {a: {"runtime": "python", "path": f"apps/{a}"} for a in apps}
    (root / "contracts" / "apps.json").write_text(json.dumps({"apps": entries}))
    return root


def fake_queue(root: Path, app: str | None = None) -> tuple[QueueManager, FakeQueueDriver]:
    driver = FakeQueueDriver()
    settings = {"default": "fake", "kinds": {"root": str(root), "app": app}}
    return QueueManager(settings).extend("fake", lambda cfg: driver), driver


@job("media.transcribe")
async def transcribe(payload: dict[str, Any], ctx: JobContext) -> None:
    return None


async def test_stores_the_notify_event_of_a_dispatch_on_the_job(tmp_path: Path) -> None:
    queue, driver = fake_queue(kinds_project(tmp_path, "media.transcribe", "ai", ["api", "ai"]))
    job_id = await queue.dispatch(transcribe, {"videoId": "v1"}, notify="call.ended:7")
    assert driver.jobs[job_id].notify == "call.ended:7"


async def test_enqueues_a_remote_payload_that_the_contract_allows(tmp_path: Path) -> None:
    queue, driver = fake_queue(kinds_project(tmp_path, "media.transcribe", "ai", ["api", "ai"]))
    job_id = await queue.dispatch(remote_job("media.transcribe"), {"videoId": "v1"})
    assert driver.jobs[job_id].job.payload == {"videoId": "v1"}


async def test_refuses_a_remote_kind_with_no_contract_file(tmp_path: Path) -> None:
    queue, driver = fake_queue(kinds_project(tmp_path, "media.transcribe", "ai", ["ai"]))
    with pytest.raises(LaunchwrightError) as caught:
        await queue.dispatch(remote_job("media.unknown"), {"videoId": "v1"})
    assert (caught.value.code, driver.jobs) == ("queue.kind.unknown", {})


async def test_refuses_a_remote_payload_that_fails_the_schema(tmp_path: Path) -> None:
    queue, _ = fake_queue(kinds_project(tmp_path, "media.transcribe", "ai", ["ai"]))
    with pytest.raises(LaunchwrightError) as caught:
        await queue.dispatch(remote_job("media.transcribe"), {"videoId": 7})
    assert caught.value.code == "queue.payload.invalid"


async def test_refuses_a_remote_kind_whose_owner_app_is_missing(tmp_path: Path) -> None:
    queue, _ = fake_queue(kinds_project(tmp_path, "media.transcribe", "ai", ["api"]))
    with pytest.raises(LaunchwrightError) as caught:
        await queue.dispatch(remote_job("media.transcribe"), {"videoId": "v1"})
    assert caught.value.code == "queue.kind.owner.missing"


async def test_enqueues_any_remote_payload_with_no_kinds_folder(tmp_path: Path) -> None:
    queue, driver = fake_queue(tmp_path)
    job_id = await queue.dispatch(remote_job("media.free"), {"anything": 1})
    assert driver.jobs[job_id].job.payload == {"anything": 1}


def test_stops_the_worker_of_an_owner_app_with_no_handler(tmp_path: Path) -> None:
    queue, _ = fake_queue(kinds_project(tmp_path, "media.transcribe", "ai", ["api", "ai"]), "ai")
    with pytest.raises(BootError) as caught:
        queue.worker([])
    assert caught.value.code == "queue.kind.unhandled"


def test_stops_the_worker_of_an_app_with_a_foreign_handler(tmp_path: Path) -> None:
    queue, _ = fake_queue(kinds_project(tmp_path, "media.transcribe", "api", ["api", "ai"]))
    with pytest.raises(BootError) as caught:
        queue.worker([transcribe], app="ai")
    assert caught.value.code == "queue.kind.owner"


def test_builds_the_worker_of_an_owner_app_that_handles_its_kind(tmp_path: Path) -> None:
    queue, _ = fake_queue(kinds_project(tmp_path, "media.transcribe", "ai", ["api", "ai"]), "ai")
    assert list(queue.worker([transcribe]).jobs) == ["media.transcribe"]


def test_builds_any_worker_with_no_kinds_folder(tmp_path: Path) -> None:
    queue, _ = fake_queue(tmp_path, "ai")
    assert list(queue.worker([transcribe]).jobs) == ["media.transcribe"]


async def test_gives_the_driver_the_result_and_page_caps_of_the_settings() -> None:
    queue = QueueManager({"default": "fake", "resultMaxBytes": 100, "effects": {"pageMax": 5}})
    driver = queue.driver()
    assert isinstance(driver, FakeQueueDriver)
    assert (driver.result_max_bytes, driver.effect_page_max) == (100, 5)
    assert (await driver.effects.page(limit=5)).rows == []
    with pytest.raises(LaunchwrightError) as caught:
        await driver.effects.page(limit=6)
    assert caught.value.code == "queue.effect.page"
