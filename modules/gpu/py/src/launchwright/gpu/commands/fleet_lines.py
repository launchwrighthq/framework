"""The text of ``lw-fleet config``, ``groups`` and ``status`` from a fleet state. It does no I/O.
Money is in minor units."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any

from ..fleet.drivers.gpu_provider.contract import Machine
from ..placement.services.operator_values import OperatorView
from ..services.fleet_mode import check_name
from ..services.fleet_state import iso

type Row = Mapping[str, Any]

_LIMITS = ("daily", "max_gpus")


def amounts(value: Mapping[str, int]) -> str:
    return ", ".join(f"{currency} {amount}" for currency, amount in sorted(value.items()))


def value_text(key: str, value: Any) -> str:
    """One resolved value."""
    if key.rpartition(".")[2] in _LIMITS and value in (None, "none"):
        return "no limit"
    if value is None:
        return "-"
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, Mapping):
        return amounts(value) or "-"
    if isinstance(value, list | tuple):
        return ", ".join(str(item) for item in value) or "empty list"
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value)


def _origin(row: Row, groups: Mapping[str, str]) -> str:
    """The level and the source of a value, for example ``group video, live``. ``groups`` maps a
    pool to its group."""
    level, parts = row["level"], row["key"].split(".")
    if level == "built in":
        return "built in"
    if level == "group":
        name = parts[2] if parts[1] == "group" else groups.get(parts[2], "")
        level = f"group {name}".rstrip()
    elif level in ("pool", "card", "supplier", "service"):
        level = f"{level} {parts[2]}"
    return f"{level}, {row['source']}"


def config_lines(view: OperatorView, group: str | None = None) -> list[str]:
    """Each resolved value with its source. ``group`` keeps the values of one group and of its
    pools."""
    state = view.state
    groups = {pool["name"]: pool["group"] for pool in state["pools"]}
    rows = state["values"]
    if group is not None:
        check_name(state, "group", group)
        pools = [f"gpu.pool.{name}." for name, owner in groups.items() if owner == group]
        rows = [r for r in rows if r["key"].startswith((f"gpu.group.{group}.", *pools))]
    cells = [(r["key"], value_text(r["key"], r["value"]), _origin(r, groups)) for r in rows]
    wide = max((len(key) for key, _, _ in cells), default=0)
    lines = [f"{key:<{wide}}  {value}  ({origin})" for key, value, origin in cells]
    lines += [f"unused: {key} names nothing of the plan" for key in state["unused"]]
    return [*lines, *view_lines(view)]


def _spent(limit: Row) -> str:
    daily, spent = limit["daily"], limit["spent"]
    if not daily:
        return f"spent {amounts(spent) or '0'}, no daily limit"
    parts = [
        f"{currency} {spent.get(currency, 0)}"
        + (f" of {daily[currency]}" if currency in daily else "")
        for currency in sorted({*daily, *spent})
    ]
    return f"spent {', '.join(parts)}"


def _share(limit: Row) -> str:
    share = limit["share"]
    if share is None:
        return "no share"
    free = limit["kept"] or {"daily": {}, "gpus": 0}
    parts = [
        f"{currency} {amount} ({free['daily'].get(currency, 0)} kept)"
        for currency, amount in sorted(share["daily"].items())
    ]
    if share["gpus"]:
        parts.append(f"{share['gpus']} GPUs ({free['gpus']} kept)")
    return f"share {', '.join(parts)}"


def _gpus(limit: Row) -> str:
    most = limit["maxGpus"]
    if most is None:
        return f"{limit['gpus']} GPUs, no GPU limit"
    return f"{limit['gpus']} of {most} GPUs"


def limit_state(*limits: Row) -> str:
    """What the last of ``limits`` does now. The ones before it hold it too."""
    for row in limits:
        if row["reached"] is not None:
            return f"stopped: {row['text']}"
    for row in limits:
        if row["mode"] == "hold":
            return f"hold: {row['level']} {row['name']}".rstrip()
    most = limits[-1]["maxGpus"]
    return "full" if most is not None and limits[-1]["gpus"] >= most else "run"


def _limit(state: Row, level: str, name: str | None = None) -> Row:
    return next(
        row
        for row in state["limits"]
        if row["level"] == level and (name is None or row["name"] == name)
    )


def group_lines(view: OperatorView) -> list[str]:
    """One line per group: the spend, the share, the GPUs, the cards and the state."""
    state = view.state
    environment = _limit(state, "environment")
    lines: list[str] = []
    for group in state["groups"]:
        limit = _limit(state, "group", group["name"])
        lines.append(
            f"{group['name']:<12}  {_spent(limit)}  {_share(limit)}  {_gpus(limit)}  "
            f"cards {', '.join(group['cards']) or 'any'}  {limit_state(environment, limit)}"
        )
    return [*lines, *view_lines(view)]


def limit_lines(state: Row) -> list[str]:
    """The limits that are set, and the ones that stop something, one line each."""
    lines: list[str] = []
    for row in state["limits"]:
        is_set = row["daily"] or row["maxGpus"] is not None or row["mode"] != "run"
        if is_set or row["reached"] is not None:
            name = f"{row['level']} {row['name']}".rstrip()
            lines.append(f"limit {name}: {_spent(row)}, {_gpus(row)}, {limit_state(row)}")
    return lines


def pool_lines(state: Row) -> list[str]:
    """The pools that cannot rent, each with its reason."""
    return [
        f"pool {pool['name']} waits: {pool['reason']}, {pool['text'] or '-'}, since {pool['since']}"
        for pool in state["pools"]
        if pool["reason"] is not None
    ]


def view_lines(view: OperatorView) -> list[str]:
    """The notes of the state, its age, and the changes that no pass used yet."""
    lines = [f"note: {note}" for note in view.state["notes"]]
    if not view.fresh:
        since = "yet" if view.reported is None else f"since {iso(view.reported)}"
        lines.append(
            f"the control process has not reported {since}: these are the values of the file and "
            "the live settings"
        )
    return [*lines, *(f"the next pass uses {change}" for change in view.pending)]


def account_lines(machines: Sequence[Machine]) -> list[str]:
    """The machines on the supplier accounts that this environment does not manage."""
    return [
        f"not of this environment: machine {m.id} at {m.provider}, label {m.label}, {m.state}"
        for m in machines
    ]
