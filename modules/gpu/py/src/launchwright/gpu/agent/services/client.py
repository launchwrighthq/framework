"""The broker client of a host: the agent and its replicas use it. It holds the token only.

A replica runs a typed call in three steps. ``fetch_inputs`` streams each input from its
presigned GET and checks its size and sha256. ``put_outputs`` streams each result file to the
PUT of its slot. ``done`` reports the returned references. The presigned URLs go through a
second HTTP client with no ``Authorization`` header, so the broker token never reaches the store.
A presigned URL is a credential, so no error holds it.
"""

from __future__ import annotations

import asyncio
import functools
import hashlib
from collections.abc import AsyncIterator, Sequence
from importlib.metadata import PackageNotFoundError, version
from pathlib import Path
from typing import Any, BinaryIO, Protocol

import httpx
from launchwright.kernel import LaunchwrightError, hash_file
from pydantic import BaseModel

from ...broker.services.calls import ObjectRef
from ...broker.services.wire import (
    AGENT_VERSION_HEADER,
    BeatReply,
    Call,
    ClaimReply,
    CodeReport,
    InputUrl,
    OutputSlot,
    RegisterReply,
    ServiceBeat,
    WeightReply,
)
from .vram import VramReading

#: Bytes of one read or write of a transfer.
CHUNK = 1 << 20
#: The env key of a replica that names the HTTP proxy of the host join. A replica passes
#: its value as ``proxy``. Without a host join, the key is absent.
BROKER_PROXY = "LW_BROKER_PROXY"


@functools.cache
def agent_version() -> str:
    """The version of this package. Any value tells the broker that the agent takes service
    settings."""
    try:
        return version("launchwright-gpu")
    except PackageNotFoundError:
        # An image can hold the package as plain files.
        return "unknown"


class BrokerClient(Protocol):
    async def register(
        self, code: CodeReport | None = None, *, services: list[ServiceBeat] | None = None
    ) -> RegisterReply: ...

    async def beat(
        self,
        busy: int,
        code: CodeReport | None = None,
        *,
        vram: VramReading | None = None,
        services: list[ServiceBeat] | None = None,
    ) -> BeatReply: ...


def _code(code: CodeReport | None) -> dict[str, Any]:
    return {} if code is None else {"code": code.model_dump()}


def _services(services: list[ServiceBeat] | None) -> dict[str, Any]:
    return {} if services is None else {"services": [s.model_dump() for s in services]}


def _vram(vram: VramReading | None) -> dict[str, Any]:
    """``vram_total_mb`` and ``vram_free_mb`` of the beat body; a missing value is left out."""
    if vram is None:
        return {}
    found = {"vram_total_mb": vram.total_mb, "vram_free_mb": vram.free_mb}
    return {k: v for k, v in found.items() if v is not None}


def transfer_error(method: str, key: str, status: int | None = None) -> LaunchwrightError:
    return LaunchwrightError(
        "gpu.call.transfer",
        f"the {method} of a call object failed",
        context={"method": method, "key": key, "status": status},
    )


def file_digest(path: Path) -> tuple[str, int]:
    """The sha256 and the size of a file."""
    return hash_file(path), path.stat().st_size


def open_binary(path: Path) -> BinaryIO:
    return path.open("rb")


async def file_chunks(path: Path) -> AsyncIterator[bytes]:
    """The bytes of a file, one worker-thread read per chunk."""
    body = await asyncio.to_thread(open_binary, path)
    try:
        while chunk := await asyncio.to_thread(body.read, CHUNK):
            yield chunk
    finally:
        body.close()


class HttpBrokerClient:
    """The ``/v1`` routes over httpx. An error never carries the token."""

    def __init__(
        self,
        url: str,
        token: str,
        *,
        transport: httpx.AsyncBaseTransport | None = None,
        timeout: float = 30.0,
        storage_transport: httpx.AsyncBaseTransport | None = None,
        transfer_timeout: float = 600.0,
        proxy: str | None = None,
    ) -> None:
        """``transfer_timeout``: seconds without a byte before a GET or PUT of an object fails.
        ``proxy``: the HTTP proxy of the broker calls. The presigned URLs never use it."""
        self._http = httpx.AsyncClient(
            base_url=url.rstrip("/"),
            headers={
                "Authorization": f"Bearer {token}",
                AGENT_VERSION_HEADER: agent_version(),
            },
            transport=transport,
            timeout=timeout,
            proxy=proxy,
        )
        self._objects = httpx.AsyncClient(transport=storage_transport, timeout=transfer_timeout)

    async def close(self) -> None:
        await self._http.aclose()
        await self._objects.aclose()

    async def _post[M: BaseModel](self, path: str, body: dict[str, Any], reply: type[M]) -> M:
        try:
            response = await self._http.post(path, json=body)
        except httpx.HTTPError as error:
            raise LaunchwrightError(
                "gpu.broker.unreachable", "the broker did not answer", context={"path": path}
            ) from error
        if response.status_code >= 400:
            raise LaunchwrightError(
                "gpu.broker.refused",
                f"the broker answered {response.status_code}",
                context={"path": path, "status": response.status_code},
            )
        return reply.model_validate(response.json())

    async def register(
        self, code: CodeReport | None = None, *, services: list[ServiceBeat] | None = None
    ) -> RegisterReply:
        body = {**_code(code), **_services(services)}
        return await self._post("/v1/hosts/register", body, RegisterReply)

    async def beat(
        self,
        busy: int,
        code: CodeReport | None = None,
        *,
        vram: VramReading | None = None,
        services: list[ServiceBeat] | None = None,
    ) -> BeatReply:
        body = {"busy": busy, **_code(code), **_vram(vram), **_services(services)}
        return await self._post("/v1/hosts/beat", body, BeatReply)

    async def claim(self, services: list[str] | None = None, limit: int = 1) -> list[Call]:
        reply = await self._post(
            "/v1/calls/claim", {"services": services, "limit": limit}, ClaimReply
        )
        return reply.calls

    async def renew(self, call_id: str) -> None:
        await self._post(f"/v1/calls/{call_id}/renew", {}, _Ack)

    async def done(
        self,
        call_id: str,
        service: str,
        seconds: float,
        outputs: Sequence[ObjectRef] | None = None,
    ) -> None:
        """End a call. A typed call needs ``outputs``: the references of ``put_outputs``."""
        body: dict[str, Any] = {"service": service, "seconds": seconds}
        if outputs is not None:
            body["outputs"] = [ref.model_dump() for ref in outputs]
        await self._post(f"/v1/calls/{call_id}/done", body, _Ack)

    async def fail(self, call_id: str, error: str, retry: bool = True) -> None:
        await self._post(f"/v1/calls/{call_id}/fail", {"error": error[:2000], "retry": retry}, _Ack)

    async def weight_url(self, sha256: str) -> WeightReply:
        return await self._post("/v1/weights/url", {"sha256": sha256}, WeightReply)

    async def fetch_input(self, given: InputUrl, path: Path) -> Path:
        """Stream one input to ``path``. Raise ``gpu.call.input_invalid`` when its size or
        sha256 differs, and delete ``path``. Raise ``gpu.call.transfer`` when the GET fails."""
        digest = hashlib.sha256()
        size = 0
        try:
            async with self._objects.stream("GET", given.url) as response:
                if response.status_code >= 400:
                    raise transfer_error("GET", given.key, response.status_code)
                with path.open("wb") as out:
                    async for chunk in response.aiter_bytes(CHUNK):
                        size += len(chunk)
                        if size > given.size:
                            break
                        digest.update(chunk)
                        await asyncio.to_thread(out.write, chunk)
        except httpx.HTTPError as error:
            raise transfer_error("GET", given.key) from error
        if size != given.size or digest.hexdigest() != given.sha256:
            path.unlink(missing_ok=True)
            raise LaunchwrightError(
                "gpu.call.input_invalid",
                "a call input differs from its size or sha256",
                context={"key": given.key},
            )
        return path

    async def fetch_inputs(self, call: Call, folder: Path) -> list[Path]:
        """Each input of a typed call in ``folder``, as ``0``, ``1`` and so on, in input order."""
        folder.mkdir(parents=True, exist_ok=True)
        return [
            await self.fetch_input(given, folder / str(n)) for n, given in enumerate(call.inputs)
        ]

    async def get_object(self, url: str) -> bytes:
        """The body of a presigned GET. Raise ``gpu.call.transfer``."""
        try:
            response = await self._objects.get(url)
        except httpx.HTTPError as error:
            raise transfer_error("GET", "") from error
        if response.status_code >= 400:
            raise transfer_error("GET", "", response.status_code)
        return response.content

    async def put_object(self, url: str, path: Path) -> None:
        """Stream ``path`` to a presigned PUT. Raise ``gpu.call.transfer``."""
        await self._put(url, path, "")

    async def _put(self, url: str, path: Path, key: str) -> tuple[str, int]:
        """The PUT carries ``Content-Length``: a store refuses a chunked presigned PUT."""
        sha256, size = await asyncio.to_thread(file_digest, path)
        headers = {"Content-Length": str(size)}
        try:
            response = await self._objects.put(url, content=file_chunks(path), headers=headers)
        except httpx.HTTPError as error:
            raise transfer_error("PUT", key) from error
        if response.status_code >= 400:
            raise transfer_error("PUT", key, response.status_code)
        return sha256, size

    async def put_output(self, slot: OutputSlot, path: Path) -> ObjectRef:
        """PUT one result file to its slot. Give the reference that ``done`` reports."""
        sha256, size = await self._put(slot.url, path, slot.key)
        return ObjectRef(key=slot.key, sha256=sha256, size=size)

    async def put_outputs(self, call: Call, paths: Sequence[Path]) -> list[ObjectRef]:
        """PUT ``paths[n]`` to slot ``n`` of a typed call. Raise ``gpu.call.output_invalid``
        before any PUT for no file, or for more files than slots."""
        if not paths or len(paths) > len(call.outputs):
            raise LaunchwrightError(
                "gpu.call.output_invalid",
                "a typed call ends with one file at least and one file per slot at most",
                context={"call": call.id, "files": len(paths), "slots": len(call.outputs)},
            )
        slots = call.outputs[: len(paths)]
        return [await self.put_output(slot, path) for slot, path in zip(slots, paths, strict=True)]


class _Ack(BaseModel):
    ok: bool
