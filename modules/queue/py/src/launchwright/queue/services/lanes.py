"""Queue lanes: each job maps to one named lane by kind patterns.

A pattern is a job kind in which ``*`` matches any text, for example ``tenant.*``. A pattern may
end with one payload rule, ``tenant.*[binding=api]``: it matches a job of a matching kind whose
payload field ``binding`` reads ``api``. The longest pattern that matches a job wins, so a payload
rule beats the same kind pattern without one. A job that matches no pattern goes to the default
lane.
"""

from __future__ import annotations

import json
import re
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from fnmatch import fnmatchcase
from pathlib import Path
from typing import Any

from launchwright.kernel import LaunchwrightError, load_apps, select_app

DEFAULT_LANE = "default"

_RULE = re.compile(r"^(?P<kind>[^\[\]]+)(?:\[(?P<field>[a-z_][a-z0-9_]*)=(?P<value>[^\[\]]*)\])?$")


@dataclass(frozen=True)
class LanePattern:
    """One pattern of a lane: a kind pattern and an optional payload field rule."""

    lane: str
    text: str
    kind: str
    field: str | None = None
    value: str | None = None

    @classmethod
    def parse(cls, lane: str, text: str) -> LanePattern:
        """Raise ``queue.lane.pattern`` for a pattern that is not ``<kind>`` or
        ``<kind>[<field>=<value>]``."""
        found = _RULE.match(text)
        if found is None:
            raise LaunchwrightError(
                "queue.lane.pattern",
                f"lane pattern '{text}' of lane '{lane}' is invalid; use a kind pattern such as"
                " tenant.* with an optional payload rule such as [binding=api]",
                context={"lane": lane, "pattern": text},
            )
        return cls(lane, text, found["kind"], found["field"], found["value"])

    def matches(self, kind: str, payload: Mapping[str, Any] | None) -> bool:
        """True when the kind matches and, for a payload rule, the field reads the value."""
        if not fnmatchcase(kind, self.kind):
            return False
        if self.field is None:
            return True
        return payload is not None and field_text(payload.get(self.field)) == self.value


def field_text(value: Any) -> str | None:
    """A payload value as Postgres ``payload->>field`` gives it: text as is, JSON for the rest,
    None for a missing value or JSON null."""
    if value is None or isinstance(value, str):
        return value
    return json.dumps(value)


@dataclass(frozen=True)
class LaneRoutes:
    """The claim filter of a worker whose lanes have payload rules. A job of kind ``k`` belongs
    to the worker when the first rule of ``rules`` for ``k`` whose field reads its value says
    ``take``, or, with no such rule, when ``k`` is in ``plain``."""

    plain: tuple[str, ...]
    rules: tuple[tuple[str, str, str, bool], ...]
    """(kind, field, value, take), the longest pattern first."""

    def takes(self, kind: str, payload: Mapping[str, Any]) -> bool:
        """The filter on one job, as the SQL of the ``postgres`` driver reads it."""
        for rule_kind, name, value, take in self.rules:
            if rule_kind == kind and field_text(payload.get(name)) == value:
                return take
        return kind in self.plain

    def as_json(self) -> str:
        """The rules as the JSON array that the claim statement reads."""
        rows = [{"kind": k, "field": f, "value": v, "take": t} for k, f, v, t in self.rules]
        return json.dumps(rows)


class Lanes:
    """The lane map of settings ``queue.lanes`` and ``queue.defaultLane``."""

    def __init__(
        self, lanes: Mapping[str, Sequence[str]] | None = None, default: str = DEFAULT_LANE
    ) -> None:
        self.patterns = {lane: list(patterns) for lane, patterns in (lanes or {}).items()}
        self.default = default
        self._rules = [
            LanePattern.parse(lane, text)
            for lane, patterns in self.patterns.items()
            for text in patterns
        ]

    @property
    def names(self) -> list[str]:
        """Every lane: the configured ones, then the default lane."""
        return [*self.patterns, *([] if self.default in self.patterns else [self.default])]

    def lane_of(self, kind: str, payload: Mapping[str, Any] | None = None) -> str:
        """The lane of a job of ``kind`` with ``payload``. Without a payload, a payload rule
        matches nothing. Raise ``queue.lane.ambiguous`` when two lanes have matching patterns
        of the same length."""
        best: dict[str, int] = {}
        for rule in self._rules:
            if rule.matches(kind, payload):
                best[rule.lane] = max(best.get(rule.lane, -1), len(rule.text))
        if not best:
            return self.default
        top = max(best.values())
        winners = sorted(lane for lane, length in best.items() if length == top)
        if len(winners) > 1:
            raise LaunchwrightError(
                "queue.lane.ambiguous",
                f"job kind '{kind}' matches patterns of equal length in lanes {winners}",
                context={"kind": kind, "lanes": winners},
            )
        return winners[0]

    def check(self, kinds: Iterable[str]) -> None:
        """Raise ``queue.lane.ambiguous`` for the first kind with no single lane: two kind
        patterns of equal length, or two payload rules of equal length that one payload can
        match."""
        for kind in kinds:
            self.lane_of(kind)
            rules = self._payload_rules(kind)
            for n, a in enumerate(rules):
                for b in rules[n + 1 :]:
                    apart = a.field == b.field and a.value != b.value
                    if a.lane != b.lane and len(a.text) == len(b.text) and not apart:
                        raise LaunchwrightError(
                            "queue.lane.ambiguous",
                            f"job kind '{kind}' matches payload rules of equal length in lanes"
                            f" {sorted([a.lane, b.lane])}",
                            context={"kind": kind, "lanes": sorted([a.lane, b.lane])},
                        )

    def _known(self, lanes: Sequence[str]) -> None:
        unknown = sorted(set(lanes) - set(self.names))
        if unknown:
            raise LaunchwrightError(
                "queue.lane.unknown",
                f"lanes {unknown} are not in settings queue.lanes",
                context={"lanes": unknown},
            )

    def _reach(self, kind: str) -> set[str]:
        """Every lane that a job of ``kind`` can go to, by its payload."""
        found = {self.lane_of(kind)}
        found.update(r.lane for r in self._payload_rules(kind))
        return found

    def _payload_rules(self, kind: str) -> list[LanePattern]:
        return [r for r in self._rules if r.field is not None and fnmatchcase(kind, r.kind)]

    def select(self, kinds: Iterable[str], lanes: Sequence[str] | None) -> list[str]:
        """The kinds of ``kinds`` that can belong to ``lanes``. No lanes: every kind. Raise
        ``queue.lane.unknown`` for a lane that the map does not name."""
        if not lanes:
            return list(kinds)
        self._known(lanes)
        return [kind for kind in kinds if self._reach(kind) & set(lanes)]

    def routes(self, kinds: Iterable[str], lanes: Sequence[str] | None) -> LaneRoutes | None:
        """The claim filter of a worker of ``lanes`` on ``kinds``. None when no payload rule
        decides between those lanes and others: the kind list is then the whole filter."""
        if not lanes:
            return None
        self._known(lanes)
        found_kinds = list(kinds)
        plain = [kind for kind in found_kinds if self.lane_of(kind) in lanes]
        found: list[tuple[int, str, tuple[str, str, str, bool]]] = []
        for kind in found_kinds:
            base = max(
                (len(r.text) for r in self._rules if r.field is None and r.matches(kind, None)),
                default=-1,
            )
            for r in self._payload_rules(kind):
                if len(r.text) > base and r.field is not None:
                    rule = (kind, r.field, r.value or "", r.lane in lanes)
                    found.append((len(r.text), r.lane, rule))
        rules = [rule for _length, _lane, rule in sorted(found, key=lambda f: (-f[0], f[1]))]
        if all(take == (kind in plain) for kind, _field, _value, take in rules):
            return None
        return LaneRoutes(tuple(plain), tuple(rules))


def lanes_flag(argv: Sequence[str]) -> list[str] | None:
    """The lanes of a ``--lanes a,b`` or ``--lanes=a,b`` flag in ``argv``, as TS ``lanesFlag``
    reads them. None when ``argv`` has no flag."""
    at = next((i for i, a in enumerate(argv) if a == "--lanes" or a.startswith("--lanes=")), None)
    if at is None:
        return None
    arg = argv[at]
    value = arg.split("=", 1)[1] if "=" in arg else (argv[at + 1] if at + 1 < len(argv) else "")
    return [lane.strip() for lane in value.split(",") if lane.strip()]


def process_lanes(root: Path, name: str) -> list[str] | None:
    """The lanes of process ``<app>.<process>`` in ``<root>/contracts/apps.json``. None when the
    process lists no lanes: its worker takes every lane. A ``--lanes`` flag wins over both."""
    _, process = select_app(load_apps(root), name)
    if process is None:
        raise LaunchwrightError(
            "queue.lane.process",
            f"'{name}' names no process; use <app>.<process>",
            context={"name": name},
        )
    return list(process.lanes) or None
