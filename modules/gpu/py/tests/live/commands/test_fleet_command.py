"""The live check: ``lw fleet`` rents one GPU host, the host runs a small model, the fleet
releases the host and writes its cost ledger row.

Run on request only::

    LW_TEST_LIVE=runpod,vast LW_TEST_LIVE_CONFIG=<config.json> \\
        uv run pytest -s modules/gpu/py/tests/live

``config.json`` names the env file that holds ``RUNPOD_KEY`` and ``VASTAI_KEY``:
``{"envFile": "<path>", "evidenceDir": "<folder, optional>"}``. The test reads the file and
prints no value of it.

The host runs the job as its container command, not through the broker: the broker URL is a
placeholder, and the host never calls it. The job trains a small network on the GPU, prints one
``LW_LIVE_RESULT`` line, then sleeps. After ``DEADMAN_SECONDS`` the job destroys its own machine
with the key that the platform gives it, so a test that dies early leaves no machine running.
"""

from __future__ import annotations

import asyncio
import base64
import json
import os
import re
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from dishka import AsyncContainer
from launchwright.gpu import HostRecord, QuarantineRules
from launchwright.gpu.commands.fleet_command import (
    build_container,
    fleet_quarantine_add,
    fleet_release,
    fleet_rent,
    fleet_shapes,
)
from launchwright.gpu.fleet import Fleet, GpuFleetManager
from launchwright.gpu.fleet.drivers.gpu_provider.contract import GpuProvider
from launchwright.kernel import Clock, LaunchwrightError
from launchwright.testing import live

LABEL_PREFIX = "launchwright-live-"
#: The time this test waits for the result line. The plugin ends a test at 300 seconds.
WAIT_SECONDS = 255
#: The host destroys itself this long after the job, when nobody released it.
DEADMAN_SECONDS = 900
#: The highest hourly price that this test rents, in US cents.
MAX_PRICE_MINOR = 30

JOB = f"""
import json, os, time, traceback, urllib.request
t0 = time.time()
try:
    import torch
    d = torch.device("cuda")
    torch.manual_seed(0)
    model = torch.nn.Sequential(
        torch.nn.Linear(64, 256), torch.nn.ReLU(), torch.nn.Linear(256, 1)
    ).to(d)
    x = torch.randn(8192, 64, device=d)
    y = x[:, :8].sum(1, keepdim=True).tanh()
    opt = torch.optim.Adam(model.parameters(), lr=1e-3)
    first = None
    for _ in range(500):
        opt.zero_grad()
        loss = torch.nn.functional.mse_loss(model(x), y)
        loss.backward()
        opt.step()
        first = loss.item() if first is None else first
    torch.cuda.synchronize()
    print("LW_LIVE_RESULT " + json.dumps({{
        "gpu": torch.cuda.get_device_name(0),
        "torch": torch.__version__,
        "params": sum(p.numel() for p in model.parameters()),
        "steps": 500,
        "loss_first": round(first, 4),
        "loss_last": round(loss.item(), 4),
        "seconds": round(time.time() - t0, 2),
    }}), flush=True)
except Exception:
    print("LW_LIVE_ERROR " + traceback.format_exc().replace("\\n", " | "), flush=True)
time.sleep({DEADMAN_SECONDS})
env = os.environ
if env.get("RUNPOD_POD_ID") and env.get("RUNPOD_API_KEY"):
    url = "https://api.runpod.io/v2/pods/" + env["RUNPOD_POD_ID"]
    key = env["RUNPOD_API_KEY"]
else:
    url = "https://console.vast.ai/api/v0/instances/" + env.get("CONTAINER_ID", "") + "/"
    key = env.get("CONTAINER_API_KEY", "")
req = urllib.request.Request(url, method="DELETE", headers={{"Authorization": "Bearer " + key}})
urllib.request.urlopen(req, timeout=30)
"""

COMMAND = (
    f"echo {base64.b64encode(JOB.encode()).decode()} | base64 -d > /tmp/lw_job.py"
    " && python3 /tmp/lw_job.py"
)

#: One shape and one pool per supplier. Each image is a public PyTorch image that the hosts of
#: that supplier often hold in their cache.
SUPPLIERS: dict[str, dict[str, Any]] = {
    "runpod": {
        "image": "runpod/pytorch:2.1.0-py3.10-cuda11.8.0-devel-ubuntu22.04",
        "driver": {"cloudType": "SECURE"},
    },
    "vast": {
        "image": "pytorch/pytorch:2.1.2-cuda11.8-cudnn8-runtime",
        "driver": {},
        "shape": {"minInetDownMbps": 1000},
    },
}


def live_keys() -> tuple[dict[str, str], dict[str, Any]]:
    """The keys of the env file that ``LW_TEST_LIVE_CONFIG`` names, and that config."""
    config_path = os.environ.get("LW_TEST_LIVE_CONFIG")
    if not config_path:
        raise LaunchwrightError(
            "testing.live.config",
            "set LW_TEST_LIVE_CONFIG to a JSON file with envFile, the env file of the live keys",
        )
    config: dict[str, Any] = json.loads(Path(config_path).read_text(encoding="utf-8"))
    keys: dict[str, str] = {}
    for line in Path(config["envFile"]).read_text(encoding="utf-8").splitlines():
        match = re.match(r"^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$", line)
        if match:
            keys[match.group(1)] = match.group(2).strip().strip("'\"")
    return keys, config


def fleet_config(supplier: str, api_key: str) -> dict[str, Any]:
    """The sections that ``lw fleet`` passes for the playground, with one live supplier."""
    spec = SUPPLIERS[supplier]
    return {
        "queue": {"default": "fake"},
        "storage": {"default": "fake"},
        "gpu": {
            "store": "memory",
            "fleet": {
                "default": supplier,
                "labelPrefix": LABEL_PREFIX,
                "brokerUrl": "https://broker.launchwright-live.invalid",
                "drivers": {supplier: {"apiKey": api_key, **spec["driver"]}},
            },
            "budget": {"daily": {"USD": 300}},
            "plan": {
                "shapes": {
                    f"live-{supplier}": {
                        "vramGb": 8,
                        "diskGb": 20,
                        "maxPriceMinor": MAX_PRICE_MINOR,
                        "suppliers": [supplier],
                        "image": spec["image"],
                        "command": COMMAND,
                        **spec.get("shape", {}),
                    }
                },
                "pools": {
                    f"live-{supplier}": {
                        "shape": f"live-{supplier}",
                        "services": ["live.train"],
                        "max": 1,
                    }
                },
            },
        },
    }


async def wait_for_result(
    provider: GpuProvider, machine_id: str, clock: Clock, until: float
) -> dict[str, Any]:
    """Read the logs of the machine until the result line appears or the time is up."""
    seen = ""
    states: list[str] = []
    while clock.timestamp() < until:
        machine = await asyncio.to_thread(provider.status, machine_id)
        state = machine.raw_state if machine else "gone"
        if not states or states[-1] != state:
            states.append(state)
        try:
            seen = await asyncio.to_thread(provider.logs, machine_id, 50)
        except LaunchwrightError as error:
            seen = f"(logs: {error.code}: {error.message[:300]})"
        for line in seen.splitlines():
            if "LW_LIVE_RESULT " in line:
                try:
                    result: dict[str, Any] = json.loads(line.split("LW_LIVE_RESULT ", 1)[1])
                except ValueError as error:
                    raise AssertionError(f"the result line is not JSON: {line[:800]!r}") from error
                return {"result": result, "states": states}
            if "LW_LIVE_ERROR " in line:
                raise AssertionError(f"the job failed on the host: {line[:600]}")
        await clock.sleep(10)
    raise AssertionError(
        f"no result line in {WAIT_SECONDS} s; states {states}; last logs {seen[-400:]!r}"
    )


async def run_one(supplier: str, key_name: str) -> None:
    keys, config = live_keys()
    container: AsyncContainer = build_container(fleet_config(supplier, keys[key_name]))
    started = datetime.now(UTC)
    evidence: dict[str, Any] = {"supplier": supplier, "started": started.isoformat()}
    try:
        fleet = await container.get(Fleet)
        provider = (await container.get(GpuFleetManager)).driver(supplier)
        before = await asyncio.to_thread(provider.list, LABEL_PREFIX)
        assert before == [], f"{supplier} already holds {LABEL_PREFIX} machines: {before}"
        quotes = await fleet_shapes(fleet, quote=True)
        evidence["quote"] = [
            {"shape": q.shape, "price_minor": q.quote.price_minor, "offers": q.quote.offers}
            for q in quotes
            if q.quote is not None
        ]
        clock = await container.get(Clock)
        until = clock.timestamp() + WAIT_SECONDS
        try:
            host = (await fleet_rent(fleet, f"live-{supplier}"))[0]
        except LaunchwrightError as error:
            reason = f"{supplier} rented nothing: {error.code} {error.context}"
            raise AssertionError(reason) from error
        evidence["host"] = {
            "id": host.id,
            "machine": host.machine_id,
            "label": host.label,
            "trust": host.trust,
            "price_minor": host.price_minor,
        }
        try:
            assert host.machine_id is not None
            evidence.update(await wait_for_result(provider, host.machine_id, clock, until))
        finally:
            released = await fleet_release(fleet, host.id)
            evidence["released"] = released.state
            evidence["ledger"] = [
                {
                    "kind": row.kind,
                    "provider": row.provider,
                    "shape": row.shape,
                    "seconds": round(row.seconds, 1),
                    "amount_minor": row.amount_minor,
                    "currency": row.currency,
                }
                for row in await fleet.store.ledger(started, datetime.now(UTC) + timedelta(1))
            ]
            after = await asyncio.to_thread(provider.status, host.machine_id or "")
            left = await asyncio.to_thread(provider.list, LABEL_PREFIX)
            evidence["after_release"] = {
                "machine": after.raw_state if after else "gone",
                "running_with_prefix": [m.id for m in left if m.state in ("running", "starting")],
            }
            print(f"live {supplier} evidence: {json.dumps(evidence)}")
            if config.get("evidenceDir"):
                out = Path(config["evidenceDir"]) / f"live-{supplier}-{int(time.time())}.json"
                out.write_text(json.dumps(evidence, indent=2) + "\n", encoding="utf-8")
    finally:
        await container.close()
    assert evidence["released"] == "released"
    assert [row["kind"] for row in evidence["ledger"]] == ["machine"]
    assert evidence["after_release"]["running_with_prefix"] == []
    assert evidence["result"]["loss_last"] < evidence["result"]["loss_first"]


def machine_of(host: HostRecord) -> dict[str, Any]:
    return {
        "id": host.id,
        "instance": host.machine_id,
        "machine": host.provider_machine,
        "owner": host.provider_owner,
        "price_minor": host.price_minor,
    }


async def rent_after_quarantine(fleet: Fleet, supplier: str) -> dict[str, Any]:
    """Rent one host, release it, put its machine in quarantine and rent again. The second rent
    is a host on another machine, or no host with the skipped offer in ``tried``."""
    pool = f"live-{supplier}"
    first = (await fleet_rent(fleet, pool))[0]
    await fleet_release(fleet, first.id)
    evidence: dict[str, Any] = {"first": machine_of(first)}
    assert first.provider_machine, f"{supplier} named no machine for the first host"
    until = await fleet_quarantine_add(
        fleet, QuarantineRules(), supplier, first.provider_machine, "live check"
    )
    evidence["quarantine_until"] = until.isoformat() if until else None
    try:
        second = (await fleet_rent(fleet, pool))[0]
    except LaunchwrightError as error:
        evidence["second"] = {"code": error.code, "tried": error.context.get("tried")}
        return evidence
    await fleet_release(fleet, second.id)
    evidence["second"] = machine_of(second)
    return evidence


@live("vast")
async def test_vast_rent_skips_a_machine_that_an_operator_put_in_quarantine() -> None:
    keys, config = live_keys()
    container: AsyncContainer = build_container(fleet_config("vast", keys["VASTAI_KEY"]))
    try:
        fleet = await container.get(Fleet)
        provider = (await container.get(GpuFleetManager)).driver("vast")
        before = await asyncio.to_thread(provider.list, LABEL_PREFIX)
        assert before == [], f"vast already holds {LABEL_PREFIX} machines: {before}"
        try:
            evidence = await rent_after_quarantine(fleet, "vast")
        finally:
            for host in await fleet.own_hosts():
                await fleet_release(fleet, host.id)
        left = await asyncio.to_thread(provider.list, LABEL_PREFIX)
        evidence["running_with_prefix"] = [
            m.id for m in left if m.state in ("running", "starting")
        ]
        print(f"quarantine vast evidence: {json.dumps(evidence)}")
        if config.get("evidenceDir"):
            out = Path(config["evidenceDir"]) / f"quarantine-vast-{int(time.time())}.json"
            out.write_text(json.dumps(evidence, indent=2) + "\n", encoding="utf-8")
    finally:
        await container.close()
    first, second = evidence["first"], evidence["second"]
    assert first["owner"]
    assert evidence["running_with_prefix"] == []
    if "code" in second:
        assert second["code"] == "gpu.fleet.no_capacity"
        assert any(t.endswith("quarantined") for t in second["tried"])
    else:
        assert second["machine"] != first["machine"]


@live("runpod")
async def test_runpod_pod_runs_a_model_and_is_released() -> None:
    await run_one("runpod", "RUNPOD_KEY")


@live("vast")
async def test_vast_instance_runs_a_model_and_is_released() -> None:
    await run_one("vast", "VASTAI_KEY")
