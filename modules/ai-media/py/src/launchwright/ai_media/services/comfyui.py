"""A client of the ComfyUI HTTP API that runs one graph in the API format.

The config names a graph (a file exported with "Save (API)", or the graph itself) and binds
param names to node inputs: ``bindings = { prompt = "6.text", seed = "3.seed" }``. A run posts
the bound graph to ``/prompt``, polls ``/history/<id>`` and downloads each output file through
``/view``. ``stage_model`` places a model file, such as a LoRA, under ``modelsRoot`` for a graph.
"""

from __future__ import annotations

import copy
import json
import os
import time
import uuid
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any, ClassVar

import httpx
from launchwright.kernel import LaunchwrightError
from pydantic import Field, field_validator, model_validator

from .comfy_models import Link, stage_model_file
from .config import DriverConfig
from .errors import output_invalid
from .http import HttpApi, bearer

#: The output lists of a ComfyUI node that hold files. ``gifs`` is the list of VHS_VideoCombine.
OUTPUT_LISTS = ("images", "gifs", "videos")


class ComfyConfig(DriverConfig):
    """Config of a ``comfyui`` driver. ``graph`` is a JSON file path or the graph mapping.

    ``REQUIRED`` names the params that the bindings must bind. A driver kind sets its own.
    """

    REQUIRED: ClassVar[tuple[str, ...]] = ("prompt",)

    base_url: str = Field(min_length=1)
    graph: dict[str, Any]
    bindings: dict[str, str] = Field(min_length=1)
    output_node: str | None = None
    api_key: str | None = Field(default=None, min_length=1)
    #: The models folder of the ComfyUI server, such as ``/weights/comfyui``. ``stage_model``
    #: needs it, so the worker must share this folder with the server.
    models_root: str | None = Field(default=None, min_length=1)
    poll_seconds: float = Field(default=1.0, ge=0)
    timeout: float = Field(default=900.0, gt=0)

    @field_validator("graph", mode="before")
    @classmethod
    def _load(cls, value: Any) -> Any:
        if not isinstance(value, str):
            return value
        path = Path(value)
        if not path.is_file():
            raise ValueError(f"no graph file '{value}'")
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except json.JSONDecodeError as e:
            raise ValueError(f"graph file '{value}' is not JSON: {e.msg}") from e

    @model_validator(mode="after")
    def _bound(self) -> ComfyConfig:
        for node in self.graph.values():
            if not isinstance(node, Mapping) or "class_type" not in node:
                raise ValueError("graph must be in the API format: node id -> {class_type, inputs}")
        for name in self.REQUIRED:
            if name not in self.bindings:
                raise ValueError(f"bindings must bind '{name}' to a node input")
        for name, target in self.bindings.items():
            node, _, field = target.partition(".")
            if node not in self.graph or not field:
                raise ValueError(f"binding '{name}' = '{target}' names no node input of the graph")
        if self.output_node is not None and self.output_node not in self.graph:
            raise ValueError(f"outputNode '{self.output_node}' is not a node of the graph")
        return self


@dataclass(frozen=True)
class OutputFile:
    """One file that a graph wrote."""

    node: str
    filename: str
    data: bytes


def first_file(
    files: Iterable[OutputFile], suffixes: tuple[str, ...], kind: str, driver: str
) -> bytes:
    """The bytes of the first output file with one of the suffixes.

    Raise ``ai-media.output.invalid`` when the graph wrote no such file.
    """
    for out in files:
        if out.filename.lower().endswith(suffixes):
            return out.data
    raise output_invalid(kind, driver, f"the graph wrote no {'/'.join(suffixes)} file")


def bind(graph: Mapping[str, Any], bindings: Mapping[str, str], values: Mapping[str, Any]) -> Any:
    """A copy of the graph with each value set on its node input. ``None`` keeps the graph value.

    Raise ``ai-media.comfyui.binding`` for a value that has no binding.
    """
    bound = copy.deepcopy(dict(graph))
    for name, value in values.items():
        if value is None:
            continue
        target = bindings.get(name)
        if target is None:
            raise LaunchwrightError(
                "ai-media.comfyui.binding",
                f"The ComfyUI graph has no binding for '{name}'; add it to bindings",
                context={"param": name, "bound": sorted(bindings)},
            )
        node, _, field = target.partition(".")
        bound[node].setdefault("inputs", {})[field] = value
    return bound


class ComfyClient:
    """Runs the graph of a ``ComfyConfig``. ``sleep``, ``clock`` and ``link`` are for tests."""

    def __init__(
        self,
        driver: str,
        config: ComfyConfig,
        *,
        client: httpx.Client | None = None,
        sleep: Callable[[float], None] = time.sleep,
        clock: Callable[[], float] = time.monotonic,
        link: Link = os.link,
    ) -> None:
        self.driver = driver
        self.config = config
        self.api = HttpApi(
            driver, config.base_url, headers=bearer(config.api_key), timeout=60.0, client=client
        )
        self._sleep = sleep
        self._clock = clock
        self._link = link

    def bound(self, name: str) -> bool:
        return name in self.config.bindings

    def prompt_values(self, text: str, params: Any, optional: tuple[str, ...]) -> dict[str, Any]:
        """The values of one run: the prompt, the shared generation params, ``params.extra``, and
        each name of ``optional`` that the graph binds."""
        values: dict[str, Any] = {
            "prompt": text,
            "negative_prompt": params.negative_prompt,
            "seed": params.seed,
            "steps": params.steps,
            "guidance": params.guidance,
            "model": params.model,
            **params.extra,
        }
        for name in optional:
            if self.bound(name):
                values[name] = getattr(params, name)
        return values

    def stage_model(self, path: str | os.PathLike[str], folder: str) -> str:
        """Place the model file ``path`` in ``<modelsRoot>/<folder>/lw/`` and give the name that
        a loader input of the graph takes, such as ``lw/<sha256 12>-style.safetensors`` for the
        ``lora_name`` of a ``LoraLoader`` with ``folder = "loras"``.

        Raise ``ai-media.comfyui.models_root`` without ``modelsRoot`` and
        ``ai-media.comfyui.models_folder`` for a folder outside it.
        """
        return stage_model_file(self.driver, self.config.models_root, path, folder, self._link)

    def upload_image(self, data: bytes, filename: str) -> str:
        """Upload an input file, such as an image or an audio clip. ComfyUI keeps each input
        file through ``/upload/image``. Give the name that a ``LoadImage`` or ``LoadAudio`` node
        takes."""
        body = self.api.json(
            "POST",
            "upload/image",
            data={"type": "input", "overwrite": "true"},
            files={"image": (filename, data)},
        )
        name = body.get("name") if isinstance(body, Mapping) else None
        if not isinstance(name, str) or not name:
            raise self._error("ai-media.comfyui.failed", "upload/image gave no file name")
        subfolder = body.get("subfolder") or ""
        return f"{subfolder}/{name}" if subfolder else name

    def run(self, values: Mapping[str, Any]) -> list[OutputFile]:
        """Run the graph with the values and give every output file, in node order."""
        graph = bind(self.config.graph, self.config.bindings, values)
        queued = self.api.json(
            "POST", "prompt", json={"prompt": graph, "client_id": uuid.uuid4().hex}
        )
        prompt_id = queued.get("prompt_id") if isinstance(queued, Mapping) else None
        if not isinstance(prompt_id, str) or queued.get("node_errors"):
            raise self._error(
                "ai-media.comfyui.rejected",
                "ComfyUI did not queue the graph",
                node_errors=queued.get("node_errors") if isinstance(queued, Mapping) else None,
            )
        entry = self._wait(prompt_id)
        return self._download(entry)

    def _wait(self, prompt_id: str) -> Mapping[str, Any]:
        deadline = self._clock() + self.config.timeout
        while True:
            history = self.api.json("GET", f"history/{prompt_id}")
            entry = history.get(prompt_id) if isinstance(history, Mapping) else None
            if isinstance(entry, Mapping):
                status = entry.get("status") or {}
                if status.get("status_str") == "error":
                    raise self._error(
                        "ai-media.comfyui.failed",
                        f"ComfyUI graph {prompt_id} failed: {_failure(status)}",
                        prompt_id=prompt_id,
                    )
                if status.get("completed", True):
                    return entry
            if self._clock() >= deadline:
                raise self._error(
                    "ai-media.comfyui.timeout",
                    f"ComfyUI graph {prompt_id} did not finish in {self.config.timeout} s",
                    prompt_id=prompt_id,
                )
            self._sleep(self.config.poll_seconds)

    def _download(self, entry: Mapping[str, Any]) -> list[OutputFile]:
        files: list[OutputFile] = []
        for node, output in (entry.get("outputs") or {}).items():
            if self.config.output_node is not None and node != self.config.output_node:
                continue
            for key in OUTPUT_LISTS:
                for item in output.get(key) or []:
                    if item.get("type", "output") != "output":
                        continue
                    params = {
                        "filename": str(item["filename"]),
                        "subfolder": str(item.get("subfolder", "")),
                        "type": "output",
                    }
                    data = self.api.request("GET", "view", params=params).content
                    files.append(OutputFile(node, params["filename"], data))
        return files

    def _error(self, code: str, message: str, **context: Any) -> LaunchwrightError:
        return LaunchwrightError(code, message, context={"driver": self.driver, **context})


def _failure(status: Mapping[str, Any]) -> str:
    """The exception message of the ``execution_error`` message of a status."""
    for message in status.get("messages") or []:
        if isinstance(message, list) and len(message) == 2 and message[0] == "execution_error":
            detail = message[1] if isinstance(message[1], Mapping) else {}
            node = detail.get("node_type", "a node")
            return f"{node}: {detail.get('exception_message', 'no message')}".strip()
    return "no error message"
