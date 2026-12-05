"""The route of one task."""

from __future__ import annotations

from dataclasses import dataclass

from launchwright.kernel import LaunchwrightError
from launchwright.proxy.settings import DIRECT, ProxySettings, TaskSettings, chain_links


@dataclass(frozen=True)
class TaskRoute:
    """``chain`` is empty for the chain ``direct``. ``country`` is the task country, else
    ``defaultCountry``."""

    task: str
    chain: tuple[str, ...]
    required: bool
    strict_country: bool
    max_per_exit: int | None = None
    country: str | None = None


def task_route(settings: ProxySettings, task: str) -> TaskRoute:
    """The route of ``task``: its entry, else ``fallback``. Raise ``proxy.task.unrouted`` with
    neither."""
    entry = settings.tasks.get(task)
    if entry is None and settings.fallback is not None:
        entry = TaskSettings(chain=settings.fallback)
    if entry is None:
        raise LaunchwrightError(
            "proxy.task.unrouted",
            f'Proxy task "{task}" has no entry in proxy.tasks, and proxy.fallback is not set',
            context={"task": task},
        )
    links = chain_links(entry.chain)
    return TaskRoute(
        task=task,
        chain=() if links[0] == DIRECT else tuple(links),
        required=entry.required,
        strict_country=entry.strict_country,
        max_per_exit=entry.max_per_exit,
        country=entry.country or settings.default_country,
    )
