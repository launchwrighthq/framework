"""Credentials of the role that an EC2 instance (IMDSv2) or an ECS task runs as.

The twin of ``services/instance-credentials.mts``. It never logs a credential.
"""

from __future__ import annotations

import asyncio
import json
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, Literal

import httpx
from launchwright.kernel import (
    Clock,
    LaunchwrightError,
    ProviderCall,
    ProviderOptions,
    client_send,
    provider_request_async,
)
from launchwright.secrets.services.aws import CredentialSource, RegionSource
from launchwright.secrets.services.aws_sign import AwsCredentials

#: The time before expiry at which the source fetches new credentials.
REFRESH = timedelta(minutes=5)
IMDS_TTL_SECONDS = "21600"
_ROLE_PATH = "/latest/meta-data/iam/security-credentials/"


@dataclass(frozen=True)
class InstanceCredentialOptions:
    """``imds`` for EC2, ``ecs`` for an ECS task role. ``timeout`` is in seconds."""

    source: Literal["imds", "ecs"]
    imds_endpoint: str
    ecs_endpoint: str
    timeout: float
    ecs_relative_uri: str | None = None
    ecs_full_uri: str | None = None
    ecs_auth_token: str | None = None


def _fail(op: str, url: str) -> LaunchwrightError:
    return LaunchwrightError(
        "secrets.instance.credentials",
        f"instance: {op} at {url} failed",
        context={"op": op, "url": url},
    )


class InstanceMetadata:
    """The calls to IMDSv2 and to the ECS credential endpoint, on one httpx client."""

    def __init__(self, o: InstanceCredentialOptions, client: httpx.AsyncClient | None) -> None:
        self._o = o
        self._client = client or httpx.AsyncClient(timeout=o.timeout)

    async def close(self) -> None:
        await self._client.aclose()

    async def _call(self, op: str, method: str, url: str, headers: dict[str, str]) -> str:
        """One call through the kernel ``provider_request_async``, which follows no redirect, so
        the ECS token reaches no other host. Every failure is ``secrets.instance.credentials``."""
        call = ProviderCall(url, method=method, headers=headers)
        options = ProviderOptions(
            area="secrets.instance",
            supplier="instance",
            what=op,
            expect="text",
            accept="*/*",
            timeout_ms=int(self._o.timeout * 1000),
        )
        try:
            answer = await provider_request_async(client_send(self._client), call, options)
        except LaunchwrightError as error:
            status = error.context.get("status")
            raise _fail(f"{op} (HTTP {status})" if status is not None else op, url) from error
        text: str = answer.body
        return text

    async def _imds_token(self) -> str:
        url = f"{self._o.imds_endpoint}/latest/api/token"
        ttl = {"X-aws-ec2-metadata-token-ttl-seconds": IMDS_TTL_SECONDS}
        return await self._call("IMDSv2 token", "PUT", url, ttl)

    async def _imds_get(self, token: str, path: str, op: str) -> str:
        url = f"{self._o.imds_endpoint}{path}"
        return await self._call(op, "GET", url, {"X-aws-ec2-metadata-token": token})

    async def region(self) -> str:
        token = await self._imds_token()
        path = "/latest/meta-data/placement/region"
        return (await self._imds_get(token, path, "IMDS region")).strip()

    async def raw_credentials(self) -> dict[str, Any]:
        o = self._o
        if o.source == "ecs":
            url = o.ecs_full_uri or f"{o.ecs_endpoint}{o.ecs_relative_uri or ''}"
            headers = {"Authorization": o.ecs_auth_token} if o.ecs_auth_token else {}
            text = await self._call("ECS credentials", "GET", url, headers)
            return _parse(text, "ECS credentials", url)
        token = await self._imds_token()
        role = (await self._imds_get(token, _ROLE_PATH, "IMDS role name")).split("\n")[0].strip()
        if not role:
            reason = "IMDS role name: the instance has no IAM role"
            raise _fail(reason, o.imds_endpoint + _ROLE_PATH)
        text = await self._imds_get(token, f"{_ROLE_PATH}{role}", "IMDS credentials")
        return _parse(text, "IMDS credentials", f"{o.imds_endpoint}{_ROLE_PATH}{role}")


def _parse(text: str, op: str, url: str) -> dict[str, Any]:
    try:
        raw: dict[str, Any] = json.loads(text)
    except ValueError as error:
        raise _fail(f"{op}: the body is not JSON", url) from error
    if not raw.get("AccessKeyId") or not raw.get("SecretAccessKey"):
        raise _fail(f"{op}: the body has no AccessKeyId or SecretAccessKey", url)
    return raw


def _credentials(raw: dict[str, Any]) -> AwsCredentials:
    expiration = raw.get("Expiration")
    return AwsCredentials(
        raw["AccessKeyId"],
        raw["SecretAccessKey"],
        raw.get("Token") or None,
        datetime.fromisoformat(expiration) if expiration else None,
    )


def instance_credentials(
    metadata: InstanceMetadata, clock: Clock, refresh: timedelta = REFRESH
) -> CredentialSource:
    """A credential source that caches the role credentials until ``refresh`` (default five
    minutes) before expiry."""
    cached: AwsCredentials | None = None
    lock = asyncio.Lock()

    def fresh(c: AwsCredentials) -> bool:
        return c.expiration is None or c.expiration - clock.now() > refresh

    async def source() -> AwsCredentials:
        nonlocal cached
        async with lock:
            current = cached
            if current is None or not fresh(current):
                current = _credentials(await metadata.raw_credentials())
                cached = current
            return current

    return source


def instance_region(metadata: InstanceMetadata) -> RegionSource:
    """A region source that reads the region of the EC2 instance once."""
    region: str | None = None

    async def source() -> str:
        nonlocal region
        if region is None:
            region = await metadata.region()
        return region

    return source
