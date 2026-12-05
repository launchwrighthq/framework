"""TS and Python share one pool: Python reads and opens an assignment that the TS pool wrote, and
the TS pool reads and opens a session row that Python minted."""

from __future__ import annotations

import json
import subprocess
from pathlib import Path
from typing import Any

from launchwright.db.testing import CommittedDb
from launchwright.secrets import SealedBox
from launchwright.testing import FakeClock
from sqlalchemy.ext.asyncio import AsyncEngine

from ..support.pool import fixture, make_pool

TS = Path(__file__).resolve().parents[3] / "ts"
# The TS half: the real TS pool on the same database and the same sealed box keys.
SCRIPT = """
import { createDb } from '@launchwrighthq/db';
import { SealedBox } from '@launchwrighthq/secrets';
import { proxyConfig } from './src/config.mts';
import { ProxyEndpoint } from './src/drivers/proxy/contract.mts';
import { proxyExits } from './src/schema.mts';
import { valuesOf } from './src/services/exit-rows.mts';
import { ProxyPool } from './src/services/pool.mts';

const input = JSON.parse(process.argv.at(-1));
const db = await createDb({ driver: 'pg', url: input.url });
const box = new SealedBox(input.sealed);
const pool = new ProxyPool(proxyConfig.parse(input.config), { db, box });
try {
  for (const x of input.exits ?? []) {
    await db.insert(proxyExits).values(valuesOf(new ProxyEndpoint(x), box, { now: new Date() }));
  }
  const { holder, task } = input;
  const run = input.action === 'assign' ? pool.assign(holder, task) : pool.live(holder, task);
  const a = await run;
  const out = a && {
    id: a.id, holder: a.holder, task: a.task, profile: a.profile, exitId: a.exitId,
    driver: a.exit.driver, country: a.exit.country ?? null, url: a.exit.url(),
    assignedAt: a.assignedAt.toISOString(), expiresAt: a.expiresAt?.toISOString() ?? null,
  };
  process.stdout.write(`${JSON.stringify(out)}\\n`);
} finally {
  await db.close();
}
"""
GATEWAY = fixture("routes", "gateway.json")
CONFIG = {
    "profiles": {
        "dc": {"driver": "fake"},
        "ipr": {"driver": "iproyal", **GATEWAY["iproyal"]},
    },
    "tasks": {"monitor": "dc", "crawl": "ipr"},
}
EXIT = {
    "id": "3101",
    "profile": "dc",
    "driver": "fake",
    "scheme": "http",
    "host": "198.51.100.31",
    "port": 6101,
    "username": "dcuser1",
    "password": "ts-sealed-pass",
    "country": "US",
    "exitIp": "198.51.100.31",
}


def ts(**request: Any) -> Any:
    run = subprocess.run(
        ["node", "--import", "tsx", "--input-type=module", "-e", SCRIPT, json.dumps(request)],
        cwd=TS,
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )
    assert run.returncode == 0, run.stderr
    return json.loads(run.stdout.strip().splitlines()[-1])


def keys() -> dict[str, str]:
    return {"key": SealedBox.generate_key(), "indexKey": SealedBox.generate_key()}


async def test_python_reads_and_opens_an_assignment_that_ts_wrote(
    committed_db: CommittedDb, pool_db: AsyncEngine
) -> None:
    sealed = keys()
    written = ts(
        url=committed_db.url,
        sealed=sealed,
        config=CONFIG,
        exits=[EXIT],
        action="assign",
        holder="tenant:42",
        task="monitor",
    )
    pool = make_pool(pool_db, CONFIG, box=SealedBox(sealed["key"], sealed["indexKey"]))
    read = await pool.live("tenant:42", "monitor")
    assert read is not None
    assert (read.id, read.exit_id, read.profile, read.exit.driver) == (
        written["id"],
        "dc:3101",
        "dc",
        "fake",
    )
    assert read.exit.secret() == EXIT["password"]
    assert read.exit.url() == written["url"]
    assert (
        read.assigned_at.isoformat(timespec="milliseconds").replace("+00:00", "Z")
        == (written["assignedAt"])
    )
    again = await pool.assign("tenant:42", "monitor")
    assert again is not None
    assert again.id == written["id"]


async def test_ts_reads_and_opens_a_session_row_that_python_minted(
    committed_db: CommittedDb, pool_db: AsyncEngine
) -> None:
    sealed = keys()
    clock = FakeClock("2026-11-16T12:00:00+00:00")
    box = SealedBox(sealed["key"], sealed["indexKey"])
    pool = make_pool(pool_db, CONFIG, box=box, clock=clock)
    minted = await pool.assign("tenant:7", "crawl", country="de")
    assert minted is not None
    assert minted.expires_at is not None
    read = ts(
        url=committed_db.url,
        sealed=sealed,
        config=CONFIG,
        action="live",
        holder="tenant:7",
        task="crawl",
    )
    assert read == {
        "id": minted.id,
        "holder": "tenant:7",
        "task": "crawl",
        "profile": "ipr",
        "exitId": minted.exit_id,
        "driver": "iproyal",
        "country": "DE",
        "url": minted.exit.url(),
        "assignedAt": "2026-11-16T12:00:00.000Z",
        "expiresAt": minted.expires_at.isoformat(timespec="milliseconds").replace("+00:00", "Z"),
    }
