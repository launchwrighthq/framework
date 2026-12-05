"""The llama-cpp chat driver: a GGUF model in this process through ``llama-cpp-python``.

An optional extra: ``pip install launchwright-llm[llama-cpp]``. The profile's model is the path of
a GGUF file. The model loads once per path and stays in memory. A schema becomes a JSON grammar
(``response_format`` with the schema). Calls run in a worker thread, one at a time per model. An
error of the model becomes an ``LlmError`` of kind ``server``. A stream holds the model lock in a
producer task, never across a ``yield``, so a consumer that stops reading blocks no other call.
"""

from __future__ import annotations

import asyncio
import json
import threading
from collections.abc import AsyncIterator, Callable
from typing import Any

from launchwright.kernel import BaseDriver, optional_import

from ...services.errors import LlmError
from ...services.types import DriverProfile, merged_options, without_omit
from .contract import (
    CHAT_SPEC_VERSION,
    SCHEMA,
    STREAM,
    TOOLS,
    ChatCall,
    ChatEvent,
    ChatResult,
    Finish,
    TextDelta,
    ToolCall,
    ToolCallEvent,
    clamp_max_tokens,
    refuse_tool_images,
    system_with_schema,
)
from .openai import _args, completions_usage, stop_of_finish, to_completions_messages


def llama_cpp_available() -> bool:
    """True when ``llama_cpp`` imports."""
    return optional_import("llama_cpp") is not None


class LlamaCppChatDriver(BaseDriver):
    """Runs a GGUF model with llama.cpp. ``provider_options['llama-cpp']`` holds ``Llama()`` options
    under ``load`` (for example ``n_ctx``, ``n_gpu_layers``) and call options under other keys."""

    def __init__(self, profile: DriverProfile, factory: Any = None) -> None:
        super().__init__("llama-cpp", CHAT_SPEC_VERSION, [TOOLS, SCHEMA, STREAM])
        self.profile = profile
        self._factory = factory
        self._models: dict[str, Any] = {}
        self._lock = asyncio.Lock()
        self._producers: set[asyncio.Task[None]] = set()

    def _model(self, path: str, load: dict[str, Any]) -> Any:
        if path not in self._models:
            factory = self._factory
            if factory is None:
                module = optional_import("llama_cpp")
                if module is None:
                    raise LlmError(
                        "config",
                        "The llama-cpp driver needs llama-cpp-python:"
                        " install launchwright-llm[llama-cpp].",
                        driver="llama-cpp",
                        profile=self.profile.name,
                    )
                factory = module.Llama
            self._models[path] = factory(model_path=path, verbose=False, **load)
        return self._models[path]

    def _kwargs(self, call: ChatCall) -> tuple[dict[str, Any], dict[str, Any]]:
        refuse_tool_images(call, self.capabilities, self.name, self.profile.name)
        opts = merged_options(
            self.profile, call.provider_options, "llama-cpp", call.profile_options
        )
        load = dict(opts.pop("load", {}) or {})
        kwargs: dict[str, Any] = {
            "messages": to_completions_messages(system_with_schema(call), call.messages),
            "max_tokens": clamp_max_tokens(call.max_tokens, self.profile.max_tokens),
        }
        if call.temperature is not None and not self.profile.no_temperature:
            kwargs["temperature"] = call.temperature
        if call.tools:
            kwargs["tools"] = [
                {
                    "type": "function",
                    "function": {
                        "name": t.name,
                        "description": t.description,
                        "parameters": dict(t.parameters),
                    },
                }
                for t in call.tools
            ]
        if call.schema is not None:
            kwargs["response_format"] = {"type": "json_object", "schema": dict(call.schema.schema)}
        return dict(without_omit({**kwargs, **opts})), load

    def _result(self, data: dict[str, Any], model: str) -> ChatResult:
        choice = (data.get("choices") or [{}])[0]
        msg = choice.get("message") or {}

        calls = [
            ToolCall(
                str(tc.get("id", "")),
                tc["function"]["name"],
                json.loads(tc["function"].get("arguments") or "{}"),
            )
            for tc in msg.get("tool_calls") or []
        ]
        return ChatResult(
            str(msg.get("content") or "").strip(),
            calls,
            stop_of_finish(choice.get("finish_reason")),
            completions_usage(data.get("usage")),
            model,
            {"llama-cpp": {"id": data.get("id")}},
        )

    async def _run(self, fn: Callable[..., Any], *args: Any, **kwargs: Any) -> Any:
        """Runs one model call in a worker thread and wraps its error."""
        try:
            return await asyncio.to_thread(fn, *args, **kwargs)
        except LlmError:
            raise
        except Exception as exc:
            raise LlmError(
                "server",
                f"llama-cpp failed: {str(exc)[:300]}",
                driver="llama-cpp",
                profile=self.profile.name,
            ) from exc

    async def chat(self, call: ChatCall) -> ChatResult:
        kwargs, load = self._kwargs(call)
        async with self._lock:
            llm = self._model(call.model, load)
            data = await self._run(llm.create_chat_completion, **kwargs)
        return self._result(data, call.model)

    async def _produce(
        self,
        call: ChatCall,
        kwargs: dict[str, Any],
        load: dict[str, Any],
        out: asyncio.Queue[tuple[str, Any]],
        stop: threading.Event,
    ) -> None:
        """Runs one streamed generation under the model lock and puts each chunk into ``out``.

        The consumer never holds the lock. The queue has no bound, so a consumer that stops
        reading cannot block the generation, and max tokens bounds its length. ``stop`` ends the
        generation at the next chunk. A task cancel is not used: the worker thread would still
        run the model after the lock is free, and llama.cpp is not thread safe."""
        try:
            async with self._lock:
                llm = self._model(call.model, load)
                chunks = await self._run(llm.create_chat_completion, **kwargs, stream=True)
                text, usage = "", None
                try:
                    while not stop.is_set():
                        chunk = await self._run(next, chunks, None)
                        if chunk is None:
                            break
                        usage = chunk.get("usage") or usage
                        delta = ((chunk.get("choices") or [{}])[0]).get("delta") or {}
                        if isinstance(delta.get("content"), str):
                            text += delta["content"]
                        out.put_nowait(("chunk", chunk))
                finally:
                    close = getattr(chunks, "close", None)
                    if callable(close):
                        close()
                if usage is None and not stop.is_set():
                    tokens = await self._run(llm.tokenize, text.encode("utf-8"), add_bos=False)
                    usage = {"completion_tokens": len(tokens)}
            out.put_nowait(("end", usage))
        except LlmError as exc:
            out.put_nowait(("error", exc))

    async def stream(self, call: ChatCall) -> AsyncIterator[ChatEvent]:
        """``create_chat_completion(stream=True)`` gives OpenAI chunks with no usage, so the
        output tokens come from ``Llama.tokenize`` of the text. A producer task runs the model
        under the lock; this generator reads its queue outside the lock."""
        kwargs, load = self._kwargs(call)
        out: asyncio.Queue[tuple[str, Any]] = asyncio.Queue()
        stop = threading.Event()
        producer = asyncio.create_task(self._produce(call, kwargs, load, out, stop))
        self._producers.add(producer)

        def done(task: asyncio.Task[None]) -> None:
            # A fault that is not an LlmError, or a cancel, reaches the reader as an error.
            self._producers.discard(task)
            fault = asyncio.CancelledError() if task.cancelled() else task.exception()
            if fault is not None:
                out.put_nowait(("error", fault))

        producer.add_done_callback(done)
        text, finish, usage, rid = "", None, None, ""
        acc: dict[int, dict[str, str]] = {}
        try:
            while True:
                kind, item = await out.get()
                if kind == "error":
                    raise item
                if kind == "end":
                    usage = item
                    break
                rid = item.get("id") or rid
                choice = (item.get("choices") or [{}])[0]
                delta = choice.get("delta") or {}
                if isinstance(delta.get("content"), str) and delta["content"]:
                    text += delta["content"]
                    yield TextDelta(delta["content"])
                for tc in delta.get("tool_calls") or []:
                    cur = acc.setdefault(tc.get("index", 0), {"id": "", "name": "", "args": ""})
                    cur["id"] = tc.get("id") or cur["id"]
                    fn = tc.get("function") or {}
                    cur["name"] = fn.get("name") or cur["name"]
                    cur["args"] += fn.get("arguments") or ""
                finish = choice.get("finish_reason") or finish
        finally:
            stop.set()
        calls = [
            ToolCall(t["id"], t["name"], _args(t["args"], "llama-cpp"))
            for _, t in sorted(acc.items())
            if t["name"]
        ]
        for tc in calls:
            yield ToolCallEvent(tc)
        yield Finish(
            ChatResult(
                text.strip(),
                calls,
                stop_of_finish(finish),
                completions_usage(usage),
                call.model,
                {"llama-cpp": {"id": rid}},
            )
        )

    async def list_models(self, *, api_key: str | None = None) -> list[str]:
        return sorted(self._models)
