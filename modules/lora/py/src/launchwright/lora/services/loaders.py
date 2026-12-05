"""LoRA loaders per backend. Neither loader imports a model library.

- ``diffusers_plan`` gives the calls on a diffusers pipeline: one ``load_lora_weights`` per LoRA
  as a named adapter, then ``set_adapters`` with the weights, and ``fuse_lora`` on request.
  ``apply_plan`` makes the calls on a pipeline object.
- ``comfyui_insert`` adds a ``LoraLoaderModelOnly`` chain after the model loader of a ComfyUI
  graph (API format) and moves each consumer of the model output to the end of the chain.
"""

from __future__ import annotations

import copy
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import PurePath
from typing import Any

from launchwright.kernel import LaunchwrightError
from launchwright.lora.services.bases import DEFAULT_BASES, BaseTable

#: ComfyUI loader nodes whose output 0 is a MODEL.
MODEL_LOADERS = frozenset(
    {
        "CheckpointLoaderSimple",
        "CheckpointLoader",
        "UNETLoader",
        "UnetLoaderGGUF",
        "ImageOnlyCheckpointLoader",
    }
)
LORA_NODE = "LoraLoaderModelOnly"


@dataclass(frozen=True)
class LoraUse:
    """One LoRA in one generation.

    ``path`` is the local file for diffusers, or the file name under ComfyUI ``models/loras``.
    ``adapter`` is the adapter name (diffusers) and the node title (ComfyUI). ``base`` is the
    base-model key of the catalog row; when set, the loader checks it.
    """

    path: str
    adapter: str
    weight: float = 1.0
    base: str | None = None


@dataclass(frozen=True)
class LoaderCall:
    """One method call on a pipeline."""

    method: str
    args: tuple[Any, ...] = ()
    kwargs: Mapping[str, Any] = field(default_factory=dict)


def _check(loras: Sequence[LoraUse], loader: str, base: str | None, bases: BaseTable) -> None:
    if not loras:
        raise LaunchwrightError("lora.loader.empty", f"the {loader} loader got no LoRA")
    names = [use.adapter for use in loras]
    if len(set(names)) != len(names) or not all(names):
        raise LaunchwrightError(
            "lora.loader.adapter",
            f"each LoRA of the {loader} loader needs its own non-empty adapter name",
            context={"adapters": names},
        )
    for use in loras:
        if use.base is None:
            continue
        bases.check_loader(use.base, loader)
        if base is not None and use.base != base:
            raise LaunchwrightError(
                "lora.base.mismatch",
                f"LoRA '{use.adapter}' is for base model '{use.base}', the pipeline is '{base}'",
                context={"adapter": use.adapter, "lora": use.base, "pipeline": base},
            )


def diffusers_plan(
    loras: Sequence[LoraUse],
    *,
    base: str | None = None,
    fuse: bool = False,
    bases: BaseTable | None = None,
) -> list[LoaderCall]:
    """The diffusers calls that load ``loras`` as named adapters with their weights.

    ``base`` is the base-model key of the pipeline. With ``fuse``, the plan ends with
    ``fuse_lora`` over the adapters, which bakes the weights into the model.
    """
    _check(loras, "diffusers", base, bases or BaseTable(DEFAULT_BASES))
    plan = [
        LoaderCall(
            "load_lora_weights",
            (str(PurePath(use.path).parent),),
            {"weight_name": PurePath(use.path).name, "adapter_name": use.adapter},
        )
        for use in loras
    ]
    names = [use.adapter for use in loras]
    plan.append(
        LoaderCall("set_adapters", (names,), {"adapter_weights": [u.weight for u in loras]})
    )
    if fuse:
        plan.append(LoaderCall("fuse_lora", (), {"adapter_names": names}))
    return plan


def apply_plan(pipe: object, plan: Sequence[LoaderCall]) -> None:
    """Make each call of ``plan`` on ``pipe``. Raise ``lora.loader.method`` for a missing method."""
    for call in plan:
        method = getattr(pipe, call.method, None)
        if not callable(method):
            raise LaunchwrightError(
                "lora.loader.method",
                f"the pipeline {type(pipe).__name__} has no method {call.method}",
                context={"method": call.method},
            )
        method(*call.args, **dict(call.kwargs))


def _model_output(graph: Mapping[str, Any], model_node: str | None) -> str:
    if model_node is not None:
        if model_node not in graph:
            raise LaunchwrightError(
                "lora.comfyui.model-node",
                f"the graph has no node '{model_node}'",
                context={"node": model_node},
            )
        return model_node
    found = [
        node_id
        for node_id, node in graph.items()
        if isinstance(node, Mapping) and node.get("class_type") in MODEL_LOADERS
    ]
    if len(found) != 1:
        raise LaunchwrightError(
            "lora.comfyui.model-node",
            f"the graph has {len(found)} model loader nodes; pass model_node",
            context={"candidates": found, "loaders": sorted(MODEL_LOADERS)},
        )
    return found[0]


def _next_ids(graph: Mapping[str, Any], count: int) -> list[str]:
    numbers = [int(key) for key in graph if str(key).isdigit()]
    start = max(numbers, default=0) + 1
    return [str(start + i) for i in range(count)]


def comfyui_insert(
    graph: Mapping[str, Any],
    loras: Sequence[LoraUse],
    *,
    model_node: str | None = None,
    base: str | None = None,
    bases: BaseTable | None = None,
) -> dict[str, Any]:
    """A copy of ``graph`` with one ``LoraLoaderModelOnly`` node per LoRA, in order.

    The chain starts at output 0 (MODEL) of the model loader: ``model_node``, or the one node of
    a ``MODEL_LOADERS`` class. Every input that read that output reads the last LoRA node
    instead. Other outputs of the loader (CLIP, VAE) stay as they are.
    """
    _check(loras, "comfyui", base, bases or BaseTable(DEFAULT_BASES))
    source = _model_output(graph, model_node)
    out: dict[str, Any] = copy.deepcopy(dict(graph))
    ids = _next_ids(out, len(loras))
    previous: list[Any] = [source, 0]
    for node_id, use in zip(ids, loras, strict=True):
        out[node_id] = {
            "inputs": {"model": previous, "lora_name": use.path, "strength_model": use.weight},
            "class_type": LORA_NODE,
            "_meta": {"title": use.adapter},
        }
        previous = [node_id, 0]
    new = set(ids)
    for node_id, node in out.items():
        if node_id in new or not isinstance(node, dict):
            continue
        inputs = node.get("inputs")
        if not isinstance(inputs, dict):
            continue
        for key, value in inputs.items():
            if (
                isinstance(value, list)
                and len(value) == 2
                and str(value[0]) == source
                and value[1] == 0
            ):
                inputs[key] = list(previous)
    return out
