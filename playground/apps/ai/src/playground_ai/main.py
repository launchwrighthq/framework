"""The Python surface of the playground: a FastAPI app on ``launchwright.http`` and a queue worker
over the job table that TS writes. Both read the generated tables of ``contracts/db/snapshot.json``.
"""

from pathlib import Path
from typing import Any

from fastapi import FastAPI
from launchwright.db import create_engine
from launchwright.http import HttpProvider, create_app
from launchwright.kernel import make_container
from launchwright.llm import Library
from launchwright.queue import QueueManager, Worker
from sqlalchemy.ext.asyncio import AsyncEngine

from playground_ai.jobs import greet_job
from playground_ai.modules.chat import transcribe_job

PROMPTS = Path(__file__).parents[2] / "prompts"


def api(settings: dict[str, Any] | None = None) -> FastAPI:
    """The FastAPI app. ``/v1/prompts/{feature}/{name}`` gives the hash of a call file."""
    container = make_container([HttpProvider()], {"http": {}, **(settings or {})})
    app = create_app(container)
    library = Library(PROMPTS)

    @app.get("/v1/health")
    async def health() -> dict[str, bool]:
        return {"ok": True}

    @app.get("/v1/prompts/{feature}/{name}")
    async def prompt(feature: str, name: str) -> dict[str, str]:
        call = library.load(f"{feature}/{name}")
        return {"name": call.name, "hash": call.hash, "task": call.task}

    return app


def worker(
    url: str, *, jobs_table: str = "queue_jobs", root: Path | None = None
) -> tuple[Worker, AsyncEngine]:
    """A worker of the app ``ai`` over the shared job table, and the engine its jobs use. Boot
    checks the handlers against the kind contracts of ``root`` (default: the nearest folder with
    ``launchwright.config.ts``)."""
    engine = create_engine(url)
    kinds = {"root": str(root)} if root is not None else {}
    manager = QueueManager(
        {
            "default": "postgres",
            "drivers": {"postgres": {"url": url, "table": jobs_table}},
            "kinds": kinds,
        }
    )
    jobs = [greet_job(engine), transcribe_job(engine)]
    return manager.worker(jobs, owner="playground-ai", app="ai"), engine
