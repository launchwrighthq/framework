"""``lw fleet`` as functions, and the console script ``lw-fleet``.

    lw-fleet --config lw.toml up                  one placement pass: rent, release, stop
    lw-fleet --config lw.toml rent POOL [--count N]
    lw-fleet --config lw.toml release HOST_ID
    lw-fleet --config lw.toml down                release every live host
    lw-fleet --config lw.toml status [--json]     live hosts with their code, and the budget
    lw-fleet --config lw.toml shapes [--quote]    shapes, and with --quote the price per supplier
    lw-fleet --config lw.toml control             placement and the reapers until SIGTERM
    lw-fleet --config lw.toml quarantine [--json | add PROVIDER MACHINE | clear PROVIDER MACHINE]
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
import tomllib
from collections.abc import Mapping, Sequence
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, TextIO

from dishka import AsyncContainer
from launchwright.kernel import LaunchwrightError, make_container
from launchwright.queue import QueueProvider, uuid7
from launchwright.storage import StorageProvider

from ..budget.services.budget import Budget, BudgetState
from ..fleet.services.fleet import Fleet, ShapeQuote
from ..placement.services.quarantine import OPERATOR, Quarantine, QuarantineRules, quarantined
from ..placement.services.runner import Applied, PlacementRunner
from ..provider import GpuModuleProvider, quarantine_rules
from ..services.control import ControlPass, FleetControl
from ..services.store import HostRecord, StrikeRecord
from ..settings import GpuSettings
from .signals import stop_on_signals

#: The env key of the rent mark file that ``lw dev`` gives each surface. ``control`` writes it.
RENT_MARK = "LW_RENT_MARK"
OWNER_ELSEWHERE = "another placement runner holds the lease: this pass did nothing"


async def fleet_up(runner: PlacementRunner) -> list[Applied]:
    """One placement pass: reconcile and apply the actions."""
    return await runner.run_once()


async def fleet_rent(fleet: Fleet, pool: str, count: int = 1) -> list[HostRecord]:
    return await fleet.rent(pool, count=count)


async def fleet_release(fleet: Fleet, host_id: str) -> HostRecord:
    return await fleet.release(host_id, "lw fleet release")


async def fleet_down(fleet: Fleet) -> list[HostRecord]:
    return await fleet.down("lw fleet down")


async def fleet_status(fleet: Fleet, budget: Budget) -> tuple[list[HostRecord], BudgetState]:
    return await fleet.status(), await budget.check()


async def fleet_shapes(fleet: Fleet, quote: bool = False) -> list[ShapeQuote]:
    """The shapes of the plan; with ``quote``, the price of each supplier."""
    if quote:
        return await fleet.quotes()
    return [
        ShapeQuote(name, supplier, None)
        for name, shape in fleet.plan.shapes.items()
        for supplier in fleet.suppliers(shape)
    ]


def _known_provider(fleet: Fleet, provider: str) -> None:
    names = fleet.supplier_names()
    if provider not in names:
        raise LaunchwrightError(
            "gpu.quarantine.provider",
            f"the plan names no supplier {provider}: use one of {', '.join(names)}",
            context={"provider": provider, "suppliers": names},
        )


async def fleet_quarantine(fleet: Fleet, rules: QuarantineRules) -> list[Quarantine]:
    """The machines in quarantine now, sorted by provider and machine."""
    now = fleet.clock()
    strikes = await fleet.store.strikes(now - timedelta(seconds=rules.window_seconds))
    found = quarantined(strikes, now, rules)
    return [found[key] for key in sorted(found)]


async def fleet_quarantine_add(
    fleet: Fleet, rules: QuarantineRules, provider: str, machine: str, note: str | None = None
) -> datetime | None:
    """Write one operator strike. Gives the end of the quarantine, None when the rules have no
    steps."""
    _known_provider(fleet, provider)
    strike = StrikeRecord(
        id=f"operator-{uuid7()}",
        provider=provider,
        machine=machine,
        reason=OPERATOR,
        at=fleet.clock(),
        note=note,
    )
    await fleet.store.add_strike(strike)
    held = {(q.provider, q.machine): q for q in await fleet_quarantine(fleet, rules)}
    return held[provider, machine].until if (provider, machine) in held else None


async def fleet_quarantine_clear(fleet: Fleet, provider: str, machine: str) -> int:
    """Clear every open strike of one machine. Gives the count."""
    _known_provider(fleet, provider)
    return await fleet.store.clear_strikes(provider, machine, fleet.clock())


def host_line(h: HostRecord) -> str:
    """One host: the base, code and release that its agent reports, "-" before the first one."""
    beat = h.last_beat_at.isoformat(timespec="seconds") if h.last_beat_at else "-"
    return (
        f"{h.id}  {h.pool:<12} {h.shape:<12} {h.provider:<18} {h.state:<9} "
        f"{h.price_minor}/{h.currency}/h  machine {h.provider_machine or '-'}  beat {beat}  "
        f"base {h.base or '-'}  code {h.code or '-'}  release {h.release or '-'}"
    )


def host_json(h: HostRecord) -> dict[str, Any]:
    """One host of ``status --json``: the fields of ``host_line``, with no token digest."""
    return {
        "id": h.id,
        "pool": h.pool,
        "shape": h.shape,
        "provider": h.provider,
        "providerMachine": h.provider_machine,
        "providerOwner": h.provider_owner,
        "state": h.state,
        "priceMinor": h.price_minor,
        "currency": h.currency,
        "beat": h.last_beat_at.isoformat(timespec="seconds") if h.last_beat_at else None,
        "base": h.base,
        "code": h.code,
        "release": h.release,
    }


def status_json(hosts: Sequence[HostRecord], budget: BudgetState) -> str:
    """The output of ``status --json``: ``{"hosts": [...], "budget": "<budget line>"}``."""
    return json.dumps({"hosts": [host_json(h) for h in hosts], "budget": budget.line()})


def quarantine_line(q: Quarantine) -> str:
    return (
        f"{q.provider:<18} {q.machine:<16} owner {q.owner or '-'}  {q.strikes} strikes  "
        f"{q.reason}  until {q.until.isoformat(timespec='seconds')}"
    )


def quarantine_json(rows: Sequence[Quarantine]) -> str:
    """The output of ``quarantine --json``: ``{"machines": [...]}``, one object per machine."""
    machines = [
        {
            "provider": q.provider,
            "machine": q.machine,
            "owner": q.owner,
            "strikes": q.strikes,
            "reason": q.reason,
            "until": q.until.isoformat(timespec="seconds"),
        }
        for q in rows
    ]
    return json.dumps({"machines": machines})


def applied_line(r: Applied) -> str:
    state = "ok" if r.ok else f"failed {r.error}"
    return f"{type(r.action).__name__:<8} {r.action} {state} {' '.join(r.hosts)}"


def pass_lines(result: ControlPass) -> list[str]:
    """The lines of one control pass, the last one a summary."""
    lines = [] if result.owner else [OWNER_ELSEWHERE]
    lines += [applied_line(r) for r in result.applied]
    lines += [f"reaped machine {machine}" for machine in result.reaped]
    lines += [f"released silent host {h.id} {h.label}" for h in result.silent]
    lines += [f"released slow host {h.id} {h.label}" for h in result.slow]
    lines += [f"failed {e.code}: {e.message}" for e in result.errors]
    lines.append(
        f"pass: {len(result.applied)} actions, {len(result.reaped)} reaped, "
        f"{len(result.silent)} silent, {len(result.slow)} slow, "
        f"renting {'yes' if result.renting else 'no'}"
    )
    return lines


def read_config(path: str | None) -> dict[str, Any]:
    """The config sections of ``path``: JSON for a ``.json`` file, else TOML."""
    if path is None:
        return {}
    try:
        text = Path(path).read_text(encoding="utf-8")
        data: Any = json.loads(text) if path.endswith(".json") else tomllib.loads(text)
    except (OSError, ValueError) as error:
        raise LaunchwrightError(
            "gpu.config.invalid", f"cannot read config {path}", context={"config": path}
        ) from error
    if not isinstance(data, dict):
        raise LaunchwrightError(
            "gpu.config.invalid", f"config {path} is not a table", context={"config": path}
        )
    return data


def build_container(config: dict[str, Any]) -> AsyncContainer:
    return make_container(
        [QueueProvider(), StorageProvider(), GpuModuleProvider()], config, announce=False
    )


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="lw-fleet",
        description="The GPU fleet",
        epilog="Exit code 0 means success, 1 means that an action failed, 2 means bad input.",
    )
    parser.add_argument(
        "--config",
        help="file with the gpu, queue, storage and db sections: JSON for .json, else TOML",
    )
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("up", help="one placement pass")
    rent = sub.add_parser("rent", help="rent hosts for a pool")
    rent.add_argument("pool")
    rent.add_argument("--count", type=int, default=1)
    release = sub.add_parser("release", help="release one host")
    release.add_argument("host")
    sub.add_parser("down", help="release every live host")
    status = sub.add_parser("status", help="live hosts and the budget")
    status.add_argument("--json", action="store_true", help="one JSON object with hosts and budget")
    shapes = sub.add_parser("shapes", help="the shapes of the plan")
    shapes.add_argument("--quote", action="store_true", help="ask each supplier for its price")
    sub.add_parser("control", help="placement and the reapers every placement.intervalSeconds")
    _quarantine_parser(sub.add_parser("quarantine", help="the machines in quarantine"))
    return parser


def _quarantine_parser(quarantine: argparse.ArgumentParser) -> None:
    quarantine.add_argument("--json", action="store_true", help="one JSON object with machines")
    actions = quarantine.add_subparsers(dest="action")
    add = actions.add_parser("add", help="put one machine in quarantine with an operator strike")
    add.add_argument("provider")
    add.add_argument("machine")
    add.add_argument("--note", help="why, kept with the strike")
    clear = actions.add_parser("clear", help="clear every open strike of one machine")
    clear.add_argument("provider")
    clear.add_argument("machine")


async def fleet_control(
    container: AsyncContainer,
    out: TextIO,
    *,
    rent_mark: Path | None = None,
    stop: asyncio.Event | None = None,
) -> int:
    """Run the control loop until ``stop``, or until SIGTERM or SIGINT without ``stop``."""
    loop = FleetControl(
        await container.get(PlacementRunner),
        await container.get(GpuSettings),
        rent_mark=rent_mark,
    )

    def report(result: ControlPass) -> None:
        out.write("".join(line + "\n" for line in pass_lines(result)))
        out.flush()

    if stop is not None:
        await loop.run(stop, report)
        return 0
    stop = asyncio.Event()
    remove = stop_on_signals(stop)
    try:
        await loop.run(stop, report)
    finally:
        remove()
    return 0


async def run_quarantine(
    args: argparse.Namespace, fleet: Fleet, rules: QuarantineRules, out: TextIO
) -> int:
    if args.action == "add":
        until = await fleet_quarantine_add(fleet, rules, args.provider, args.machine, args.note)
        end = until.isoformat(timespec="seconds") if until else None
        state = f"in quarantine until {end}" if end else "has a strike: the quarantine is off"
        out.write(f"{args.provider} {args.machine} {state}\n")
        return 0
    if args.action == "clear":
        count = await fleet_quarantine_clear(fleet, args.provider, args.machine)
        out.write(f"{count} strikes cleared\n")
        return 0
    rows = await fleet_quarantine(fleet, rules)
    if args.json:
        out.write(quarantine_json(rows) + "\n")
        return 0
    for q in rows:
        out.write(quarantine_line(q) + "\n")
    return 0


async def run(
    args: argparse.Namespace,
    container: AsyncContainer,
    out: TextIO,
    *,
    rent_mark: Path | None = None,
) -> int:
    if args.command == "control":
        return await fleet_control(container, out, rent_mark=rent_mark)
    fleet = await container.get(Fleet)
    if args.command == "quarantine":
        rules = quarantine_rules(await container.get(GpuSettings))
        return await run_quarantine(args, fleet, rules, out)
    if args.command == "up":
        runner = await container.get(PlacementRunner)
        results = await fleet_up(runner)
        if runner.owner is False:
            out.write(OWNER_ELSEWHERE + "\n")
        for r in results:
            out.write(applied_line(r) + "\n")
        return 0 if all(r.ok for r in results) else 1
    if args.command == "rent":
        for h in await fleet_rent(fleet, args.pool, args.count):
            out.write(host_line(h) + "\n")
        return 0
    if args.command == "release":
        out.write(host_line(await fleet_release(fleet, args.host)) + "\n")
        return 0
    if args.command == "down":
        released = await fleet_down(fleet)
        out.write(f"{len(released)} hosts released\n")
        return 0
    if args.command == "status":
        hosts, budget = await fleet_status(fleet, await container.get(Budget))
        if args.json:
            out.write(status_json(hosts, budget) + "\n")
            return 0
        for h in hosts:
            out.write(host_line(h) + "\n")
        out.write(f"budget: {budget.line()}\n")
        return 0
    rows = await fleet_shapes(fleet, args.quote)
    for row in rows:
        price = (
            f"{row.quote.price_minor}/{row.quote.currency}/h ({row.quote.offers} offers)"
            if row.quote
            else (row.error or ("no offer" if args.quote else ""))
        )
        out.write(f"{row.shape:<16} {row.provider:<18} {price}\n".rstrip() + "\n")
    return 0


async def _main(
    args: argparse.Namespace, out: TextIO, err: TextIO, rent_mark: Path | None
) -> int:
    try:
        container = build_container(read_config(args.config))
    except LaunchwrightError as error:
        err.write(f"lw-fleet: {error.message}\n")
        return 2
    try:
        return await run(args, container, out, rent_mark=rent_mark)
    except LaunchwrightError as error:
        err.write(f"lw-fleet: {error.code}: {error.message}\n")
        return 1
    finally:
        await container.close()


def main(
    argv: Sequence[str] | None = None,
    out: TextIO = sys.stdout,
    err: TextIO = sys.stderr,
    env: Mapping[str, str] | None = None,
) -> int:
    args = _parser().parse_args(argv)
    mark = (os.environ if env is None else env).get(RENT_MARK)
    return asyncio.run(_main(args, out, err, Path(mark) if mark else None))


if __name__ == "__main__":
    raise SystemExit(main())
