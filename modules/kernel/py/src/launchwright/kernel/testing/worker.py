"""The number of a test worker, the lane of its run and its Redis URL, for the service fixtures."""

from __future__ import annotations

import os
import re
from collections.abc import Mapping
from urllib.parse import urlsplit, urlunsplit

from launchwright.kernel.errors import LaunchwrightError


def worker_number(environ: Mapping[str, str] | None = None) -> int:
    """The number of this test worker, from 1.

    ``VITEST_POOL_ID`` (Vitest starts at 1), else the xdist index of ``PYTEST_XDIST_WORKER``
    plus 1 (xdist starts at ``gw0``), else 1. Test databases and Redis indexes derive from it.
    """
    env = os.environ if environ is None else environ
    pool = env.get("VITEST_POOL_ID", "")
    if pool:
        if not re.fullmatch(r"[1-9]\d*", pool):
            raise LaunchwrightError(
                "testing.worker", f'VITEST_POOL_ID is "{pool}", not a number from 1.'
            )
        return int(pool)
    xdist = env.get("PYTEST_XDIST_WORKER", "")
    if xdist:
        match = re.fullmatch(r"gw(\d+)", xdist)
        if match is None:
            raise LaunchwrightError(
                "testing.worker", f'PYTEST_XDIST_WORKER is "{xdist}", not gw<N>.'
            )
        return int(match.group(1)) + 1
    return 1


def lane_number(environ: Mapping[str, str] | None = None) -> int:
    """The lane of this test run, from 0: ``LW_TEST_LANE``, else 0.

    ``lw test`` and the runner presets set it. Two runs of one checkout at once hold two lanes,
    so their test databases differ.
    """
    env = os.environ if environ is None else environ
    lane = env.get("LW_TEST_LANE", "")
    if not lane:
        return 0
    if not re.fullmatch(r"0|[1-9]\d*", lane):
        raise LaunchwrightError(
            "testing.lane",
            f'LW_TEST_LANE is "{lane}", not a number from 0. lw test sets it; '
            "do not set it by hand.",
        )
    return int(lane)


REDIS_DATABASES = 16
"""Redis has 16 databases. The worker cap of 16 matches them."""


def redis_test_url(environ: Mapping[str, str] | None = None) -> str:
    """``LW_TEST_REDIS_URL`` with the database index of this worker: the worker number minus 1."""
    env = os.environ if environ is None else environ
    base = env.get("LW_TEST_REDIS_URL")
    if not base:
        raise LaunchwrightError(
            "testing.services",
            "LW_TEST_REDIS_URL is not set. Run the tests with lw test: it starts the Redis of "
            "this checkout that the installed modules need and sets the URL.",
        )
    index = worker_number(env) - 1
    if index >= REDIS_DATABASES:
        raise LaunchwrightError(
            "testing.services",
            f"Worker {index + 1} has no Redis database: Redis has {REDIS_DATABASES}. "
            f"Run at most {REDIS_DATABASES} workers.",
        )
    return urlunsplit(urlsplit(base)._replace(path=f"/{index}"))
