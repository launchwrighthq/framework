"""Strict config objects: the base model, the keys at a path and the closest known key."""

from __future__ import annotations

import types
from collections.abc import Mapping, Sequence
from typing import Any, ClassVar, Union, get_args, get_origin

from pydantic import BaseModel, ConfigDict, model_validator

EXTRA_KEY = "extra"
"""The key of a config object that passes through as it is, for a section that feeds a provider
body. The TS sections use the same name."""


class SectionModel(BaseModel):
    """A config object that refuses a key it does not declare.

    ``ts_keys`` names the keys of the TS section that Python does not read. They pass validation
    and are dropped, so one project section serves both runtimes.
    """

    model_config = ConfigDict(extra="forbid")

    ts_keys: ClassVar[frozenset[str]] = frozenset()

    @model_validator(mode="before")
    @classmethod
    def _drop_ts_keys(cls, data: Any) -> Any:
        if cls.ts_keys and isinstance(data, Mapping):
            return {k: v for k, v in data.items() if k not in cls.ts_keys}
        return data


def edit_distance(a: str, b: str) -> int:
    """The fewest single-character inserts, deletes and changes that turn ``a`` into ``b``."""
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        row = [i]
        for j, cb in enumerate(b, 1):
            row.append(min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = row
    return prev[-1]


def closest_key(key: str, known: Sequence[str]) -> str | None:
    """The known key nearest to ``key`` by edit distance, case ignored. The first wins a tie."""
    best: str | None = None
    best_distance = -1
    for candidate in known:
        d = edit_distance(key.lower(), candidate.lower())
        if best is None or d < best_distance:
            best, best_distance = candidate, d
    return best


def _members(tp: Any) -> list[Any]:
    """The types that one annotation stands for: a union opens up."""
    origin = get_origin(tp)
    if origin is Union or origin is types.UnionType:
        return [m for arg in get_args(tp) for m in _members(arg)]
    return [tp]


def _is_model(tp: Any) -> bool:
    return isinstance(tp, type) and issubclass(tp, BaseModel)


def _child(tp: Any, part: str | int) -> list[Any]:
    """The types one step down ``part``: a field of a model, a mapping value or a sequence item."""
    if _is_model(tp):
        return [f.annotation for name, f in tp.model_fields.items() if part in (name, f.alias)]
    args = get_args(tp)
    if get_origin(tp) in (dict, Mapping) and len(args) == 2:
        return [args[1]]
    if get_origin(tp) in (list, tuple, Sequence) and args:
        return [args[0]]
    return []


def known_keys(model: type[BaseModel], path: Sequence[str | int]) -> list[str]:
    """The input names of the models at ``path`` below ``model``: the alias, else the field name,
    then the ``ts_keys`` of a ``SectionModel``."""
    level: list[Any] = [model]
    for part in path:
        level = [c for tp in level for m in _members(tp) for c in _child(m, part)]
    keys: list[str] = []
    for tp in (m for t in level for m in _members(t) if _is_model(m)):
        keys += [f.alias or name for name, f in tp.model_fields.items()]
        keys += sorted(getattr(tp, "ts_keys", frozenset()))
    return list(dict.fromkeys(keys))
