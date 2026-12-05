"""The case list of ``fixtures/contract/pool.cases.json``. The TS suites read the same file."""

import json
from pathlib import Path
from typing import Any

from launchwright.proxy import Proxy

POOL_CASES: dict[str, Any] = json.loads(
    (Path(__file__).resolve().parents[3] / "fixtures" / "contract" / "pool.cases.json").read_text(
        encoding="utf-8"
    )
)

#: The rules that run without a service, in tests/contract.
CONTRACT_RULES = ("closeness", "nearest", "rank", "leaseOptions", "pick", "leaseBook", "breaker")

#: The rules that run the pool on the test Postgres, in tests/integration.
INTEGRATION_RULES = ("assign",)

#: The port of a case proxy. No test dials it.
PROXY_PORT = 8000


def cases_of(rule: str) -> list[dict[str, Any]]:
    return [c for c in POOL_CASES["cases"] if c["input"]["rule"] == rule]


def endpoint(p: dict[str, Any]) -> Proxy:
    """A dialable endpoint of the fake profile for a proxy of a case."""
    return Proxy(
        id=p["id"],
        profile="fake",
        driver="fake",
        scheme="http",
        host="192.0.2.1",
        port=PROXY_PORT,
        country=p.get("country"),
    )
