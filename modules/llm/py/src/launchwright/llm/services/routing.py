"""Task routing: the chain syntax of contracts/llm-routing.schema.json, as in TS."""

from __future__ import annotations

import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from typing import Literal

from launchwright.kernel import LaunchwrightError

from .limits import TaskLimits

KNOWN_FLAGS = ("nothink", "think", "json", "nocache", "notemp")
"""The flags that a link can carry. An unknown flag fails at boot."""
MAX_LINKS = 8
_PROFILE = re.compile(r"^[a-z][a-z0-9_-]*$")
_MODEL = re.compile(r"^[A-Za-z0-9._/@+-]*$")
_FLAGS = re.compile(r"^[a-z][a-z0-9_]*(,[a-z][a-z0-9_]*)*$")
_TASK = re.compile(r"^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$")

type RouteSource = Literal["request", "override", "task", "fallback"]


@dataclass(frozen=True)
class RouteLink:
    """One link: ``profile[:model][:flags]``, or ``profile:[model][:flags]`` for a model with a
    colon. ``model`` None: the profile default."""

    profile: str
    model: str | None = None
    flags: tuple[str, ...] = ()


@dataclass(frozen=True)
class Override:
    tasks: Mapping[str, str]
    locale: str | None = None
    tenant: str | None = None


@dataclass(frozen=True)
class Routing:
    """The routing section: the contract object plus a fallback chain. ``limits`` holds the
    limits of each task, for every chain of the task."""

    tasks: Mapping[str, str] = field(default_factory=dict)
    overrides: Sequence[Override] = ()
    fallback: str | None = None
    limits: Mapping[str, TaskLimits] = field(default_factory=dict)


def _invalid(chain: str, reason: str) -> LaunchwrightError:
    return LaunchwrightError(
        "llm.route.invalid",
        f'Invalid chain "{chain}": {reason}.',
        context={"chain": chain, "reason": reason},
    )


def _parts(chain: str, link: str) -> tuple[str, str | None, str | None]:
    """The profile, model and flags of a link. A model in brackets (``local:[llama3.1:8b]``) may
    hold a colon; the brackets are not part of it."""
    profile, sep, rest = link.partition(":")
    if not sep or not rest.startswith("["):
        parts = link.split(":")
        if len(parts) > 3:
            raise _invalid(chain, f'link "{link}" has more than three parts')
        if len(parts) > 1 and not _MODEL.match(parts[1]):
            raise _invalid(chain, f'link "{link}" has an invalid model')
        return profile, parts[1] if len(parts) > 1 else None, parts[2] if len(parts) > 2 else None
    close = rest.find("]")
    if close < 0:
        raise _invalid(chain, f'link "{link}" opens a bracket and does not close it')
    if close == 1:
        raise _invalid(chain, f'link "{link}" has empty brackets')
    tail = rest[close + 1 :]
    if tail and not tail.startswith(":"):
        raise _invalid(chain, f'link "{link}" has text after the closing bracket')
    if ":" in tail[1:]:
        raise _invalid(chain, f'link "{link}" has more than three parts')
    return profile, rest[1:close], tail[1:] if tail else None


def parse_chain(chain: str) -> list[RouteLink]:
    """Parses ``anthropic:claude-opus-4-8|openai::json|local:[llama3.1:8b]:nothink``. Raises
    ``llm.route.invalid``."""
    if chain == "":
        raise _invalid(chain, "it is empty")
    if re.search(r"\s", chain):
        raise _invalid(chain, "it has a space")
    links = chain.split("|")
    if len(links) > MAX_LINKS:
        raise _invalid(chain, f"it has {len(links)} links, at most {MAX_LINKS} are allowed")
    out = []
    for link in links:
        profile, model, flags = _parts(chain, link)
        if not _PROFILE.match(profile):
            raise _invalid(chain, f'link "{link}" has no valid profile name')
        if flags is not None and not _FLAGS.match(flags):
            raise _invalid(chain, f'link "{link}" has invalid flags')
        out.append(
            RouteLink(profile, model or None, tuple(flags.split(",")) if flags is not None else ())
        )
    return out


def format_chain(links: Sequence[RouteLink]) -> str:
    """Links back to the chain syntax, in canonical form. A model with a character outside the
    plain set goes in brackets."""
    parts = []
    for link in links:
        model = link.model or ""
        if not _MODEL.match(model):
            model = f"[{model}]"
        if link.flags:
            parts.append(f"{link.profile}:{model}:{','.join(link.flags)}")
        else:
            parts.append(f"{link.profile}:{model}" if model else link.profile)
    return "|".join(parts)


def unknown_flags(links: Sequence[RouteLink]) -> list[str]:
    seen: list[str] = []
    for link in links:
        for f in link.flags:
            if f not in KNOWN_FLAGS and f not in seen:
                seen.append(f)
    return seen


def is_task_name(task: str) -> bool:
    return bool(_TASK.match(task))


@dataclass(frozen=True)
class RoutingProblem:
    key: str
    reason: str


def check_routing(
    routing: Routing, profiles: Sequence[str], prefix: str = "llm"
) -> list[RoutingProblem]:
    """Every problem of a routing section: syntax, unknown flags, profiles not configured."""
    problems: list[RoutingProblem] = []

    def check(key: str, chain: str) -> None:
        try:
            links = parse_chain(chain)
        except LaunchwrightError as exc:
            problems.append(RoutingProblem(key, exc.message))
            return
        flags = unknown_flags(links)
        if flags:
            problems.append(
                RoutingProblem(
                    key,
                    f'chain "{chain}" has unknown flags {", ".join(flags)}'
                    f" (known: {', '.join(KNOWN_FLAGS)})",
                )
            )
        for link in links:
            if link.profile not in profiles:
                configured = ", ".join(profiles) or "none"
                problems.append(
                    RoutingProblem(
                        key,
                        f'chain "{chain}" names profile "{link.profile}", which is not'
                        f" configured (configured: {configured})",
                    )
                )

    def tasks(mapping: Mapping[str, str], at: str) -> None:
        for task, chain in mapping.items():
            if not is_task_name(task):
                problems.append(
                    RoutingProblem(f"{at}.{task}", f'"{task}" is not a valid task name')
                )
            check(f"{at}.{task}", chain)

    tasks(routing.tasks, f"{prefix}.tasks")
    for i, o in enumerate(routing.overrides):
        tasks(o.tasks, f"{prefix}.overrides.{i}.tasks")
    for task in routing.limits:
        if not is_task_name(task):
            problems.append(
                RoutingProblem(f"{prefix}.limits.{task}", f'"{task}" is not a valid task name')
            )
    if routing.fallback is not None:
        check(f"{prefix}.fallback", routing.fallback)
    return problems


def _locale_matches(rule: str | None, locale: str | None) -> bool:
    if not rule or not locale:
        return False
    return rule == locale or ("-" not in rule and locale.split("-")[0] == rule)


def resolve_chain(
    routing: Routing,
    task: str,
    *,
    tenant: str | None = None,
    locale: str | None = None,
    request: str | None = None,
) -> tuple[list[RouteLink], RouteSource, str]:
    """The chain of a task: the request chain, the first matching override with a tenant, the first
    matching override with only a locale, the task chain, the fallback chain. Raises
    ``llm.task.unrouted``."""
    if request is not None:
        return parse_chain(request), "request", request
    if tenant:
        for o in routing.overrides:
            if (
                o.tenant == tenant
                and (o.locale is None or _locale_matches(o.locale, locale))
                and task in o.tasks
            ):
                return parse_chain(o.tasks[task]), "override", o.tasks[task]
    if locale:
        for o in routing.overrides:
            if o.tenant is None and _locale_matches(o.locale, locale) and task in o.tasks:
                return parse_chain(o.tasks[task]), "override", o.tasks[task]
    if task in routing.tasks:
        return parse_chain(routing.tasks[task]), "task", routing.tasks[task]
    if routing.fallback:
        return parse_chain(routing.fallback), "fallback", routing.fallback
    raise LaunchwrightError(
        "llm.task.unrouted",
        f'Task "{task}" has no chain and there is no fallback chain.'
        f" Set llm.tasks.{task} or llm.fallback.",
        context={"task": task},
    )
