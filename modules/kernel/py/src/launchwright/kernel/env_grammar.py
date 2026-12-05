"""The env grammar of named profiles and task chains that proxy and llm share."""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping
from typing import NoReturn, NotRequired, TypedDict

from .errors import LaunchwrightError

_WORDS = re.compile(r"[A-Z0-9]+(?:_[A-Z0-9]+)*")
_RESERVED = frozenset({"TASK", "DIRECT"})


class EnvProfiles(TypedDict):
    """The config that ``env_profiles`` builds."""

    profiles: dict[str, dict[str, str]]
    tasks: dict[str, str]
    fallback: NotRequired[str]


def _fail(key: str, reason: str) -> NoReturn:
    raise LaunchwrightError(
        "kernel.env.profiles", f'The env key "{key}" {reason}.', context={"key": key}
    )


def _camel(suffix: str) -> str:
    """``API_KEY`` gives ``apiKey``."""
    first, *rest = suffix.lower().split("_")
    return first + "".join(word[:1].upper() + word[1:] for word in rest)


def _lower_chain(chain: str) -> str:
    """Lower-case the profile name of each link of an ``a|b:mode`` chain and keep the rest."""
    links = []
    for link in chain.split("|"):
        name, colon, rest = link.partition(":")
        links.append(name.lower() + colon + rest)
    return "|".join(links)


def _task_keys(head: str, tasks: Iterable[str]) -> dict[str, str]:
    """The env key suffix of each task name: upper case, each character outside A-Z0-9 is ``_``."""
    by_key: dict[str, str] = {}
    for task in tasks:
        suffix = re.sub(r"[^A-Z0-9]", "_", task.upper())
        if suffix == "FALLBACK" or suffix in by_key:
            _fail(head + suffix, "is the key of more than one task or of the fallback")
        by_key[suffix] = task
    return by_key


def _declared_names(entries: list[tuple[str, str]], head: str, task_head: str) -> list[str]:
    """The profile names that the ``<PREFIX>_<NAME>_DRIVER`` keys declare, longest first."""
    names = []
    for key, _ in entries:
        if not key.startswith(head) or not key.endswith("_DRIVER"):
            continue
        name = key[len(head) : -len("_DRIVER")]
        if name in _RESERVED:
            _fail(key, f'declares the reserved profile name "{name.lower()}"')
        if key.startswith(task_head):
            continue
        if not _WORDS.fullmatch(name):
            _fail(key, 'declares a name that is not upper-case letters, digits and single "_"')
        names.append(name)
    return sorted(names, key=len, reverse=True)


def env_profiles(
    env: Mapping[str, str],
    prefix: str,
    *,
    tasks: Iterable[str],
    refs: Mapping[str, str] | None = None,
) -> EnvProfiles:
    """Build ``{profiles, tasks, fallback}`` from the ``<prefix>_*`` keys of ``env``.

    Reads only ``env`` and skips an empty value. Raises ``kernel.env.profiles`` with
    ``context["key"]`` for an unknown task key, a key of no declared profile, a reserved profile
    name or a task key collision.
    """
    head, task_head = f"{prefix}_", f"{prefix}_TASK_"
    task_names = list(tasks)
    refs = refs or {}
    entries = [(k, v) for k, v in env.items() if k.startswith(head) and v]
    by_task_key = _task_keys(task_head, task_names)
    names = _declared_names(entries, head, task_head)
    out: EnvProfiles = {"profiles": {name.lower(): {} for name in names}, "tasks": {}}
    for key, value in entries:
        if key.startswith(task_head):
            suffix = key[len(task_head) :]
            if suffix == "FALLBACK":
                out["fallback"] = _lower_chain(value)
            elif suffix in by_task_key:
                out["tasks"][by_task_key[suffix]] = _lower_chain(value)
            else:
                _fail(key, f"names no declared task (declared: {', '.join(task_names) or 'none'})")
            continue
        name = next((n for n in names if key.startswith(f"{head}{n}_")), None)
        if name is None:
            _fail(key, "belongs to no declared profile: set its <NAME>_DRIVER key")
        suffix = key[len(head) + len(name) + 1 :]
        if not _WORDS.fullmatch(suffix):
            _fail(key, 'has a field name that is not upper-case letters, digits and single "_"')
        ref = refs.get(suffix) if suffix != "DRIVER" else None
        field = "driver" if suffix == "DRIVER" else (ref or _camel(suffix))
        profile = out["profiles"][name.lower()]
        if field in profile:
            _fail(key, f'sets the field "{field}" a second time')
        profile[field] = value if ref is None else key
    return out
