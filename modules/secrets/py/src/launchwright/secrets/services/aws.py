"""The AWS JSON 1.1 protocol of the AWS store drivers, over httpx and SigV4.

The module reads no environment variable, so it has no default credential chain: a driver takes
``accessKeyId`` and ``secretAccessKey``, or the role credentials of the ``instance`` driver.
"""

from __future__ import annotations

import json
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any

import httpx
from launchwright.kernel import (
    Clock,
    LaunchwrightError,
    ProviderCall,
    ProviderOptions,
    SystemClock,
    client_send,
    provider_request_async,
)
from launchwright.secrets.services.aws_sign import AwsCredentials, SignTarget, authorization
from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

type CredentialSource = Callable[[], Awaitable[AwsCredentials]]
type RegionSource = Callable[[], Awaitable[str]]

#: Error names of a throttle or a service fault: a later attempt can pass.
TRANSIENT_ERRORS = frozenset(
    {
        "RequestLimitExceeded",
        "LimitExceededException",
        "ThrottlingException",
        "ServiceUnavailableException",
        "InternalError",
        "InternalServerError",
        "InternalServerErrorException",
    }
)

TIMEOUT_SECONDS = 10.0

_ANY_STATUS = tuple(range(300, 600))
"""Every status outside 2xx. ``provider_request_async`` returns it, and ``call`` reads the AWS
error name of it. A 3xx is never followed."""


class AwsConfig(BaseModel):
    """The keys of both AWS drivers, as in the TS config. ``kmsKeyId`` is for a TS write."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")

    access_key_id: str | None = Field(default=None, min_length=1)
    secret_access_key: str | None = Field(default=None, min_length=1)
    session_token: str | None = Field(default=None, min_length=1)
    region: str | None = Field(default=None, min_length=1)
    endpoint: str | None = None
    max_attempts: int = Field(default=3, ge=1)
    kms_key_id: str | None = Field(default=None, min_length=1)
    timeout_seconds: float = Field(default=TIMEOUT_SECONDS, gt=0)


@dataclass(frozen=True)
class AwsAccess:
    """What a driver gets besides its config: a credential source and a region source."""

    credentials: CredentialSource | None = None
    region: str | RegionSource | None = None


def _config_error(driver: str, code: str, reason: str, key: str) -> LaunchwrightError:
    return LaunchwrightError(f"secrets.aws.{code}", f"{driver}: {reason}", context={"key": key})


def _credentials(driver: str, cfg: AwsConfig, access: AwsAccess) -> CredentialSource:
    if access.credentials is not None:
        return access.credentials
    if bool(cfg.access_key_id) != bool(cfg.secret_access_key):
        missing = "secretAccessKey" if cfg.access_key_id else "accessKeyId"
        raise _config_error(
            driver, "credentials", "accessKeyId and secretAccessKey must be set together", missing
        )
    if not cfg.access_key_id or not cfg.secret_access_key:
        raise _config_error(
            driver,
            "credentials",
            "the Python driver has no default credential chain: set accessKeyId and "
            "secretAccessKey, or use the instance driver",
            "accessKeyId",
        )
    static = AwsCredentials(cfg.access_key_id, cfg.secret_access_key, cfg.session_token)

    async def fixed() -> AwsCredentials:
        return static

    return fixed


def error_name(response: httpx.Response) -> str:
    """The AWS error name of a refused call, from ``__type`` or ``x-amzn-errortype``."""
    try:
        kind = str(response.json().get("__type", ""))
    except ValueError:
        kind = ""
    if not kind:
        kind = response.headers.get("x-amzn-errortype", "").split(":", 1)[0]
    return kind.rsplit("#", 1)[-1] or f"HTTP {response.status_code}"


def aws_error(driver: str, op: str, key: str, name: str) -> LaunchwrightError:
    """The error of a failed call. It names the driver, the operation and the key, never a value."""
    return LaunchwrightError(
        f"secrets.{driver}.{op}",
        f'{driver}: {op} of "{key}" failed ({name})',
        context={"driver": driver, "op": op, "secret": key},
    )


class AwsJsonClient:
    """Signed calls of one AWS JSON 1.1 service, such as ``ssm`` with the target ``AmazonSSM``."""

    def __init__(
        self,
        driver: str,
        service: str,
        target: str,
        cfg: AwsConfig,
        access: AwsAccess,
        *,
        client: httpx.AsyncClient | None = None,
        clock: Clock | None = None,
    ) -> None:
        region = access.region if access.region is not None else cfg.region
        if region is None:
            raise _config_error(driver, "region", "the key region is missing", "region")
        self._driver, self._service, self._target = driver, service, target
        #: The code prefix of a provider request: ``<area>.unavailable`` is a call with no answer.
        self._area = f"secrets.{driver}.http"
        self._cfg = cfg
        self._region: str | RegionSource = region
        self._credentials = _credentials(driver, cfg, access)
        self._client = client or httpx.AsyncClient(timeout=cfg.timeout_seconds)
        self._clock = clock or SystemClock()

    async def call(
        self,
        op: str,
        payload: dict[str, Any],
        *,
        label: str,
        key: str,
        not_found: str | None = None,
    ) -> dict[str, Any] | None:
        """The answer of ``<target>.<op>``, or None when AWS answers ``not_found``.

        ``label`` names the driver operation in an error, ``key`` the secret.
        """
        attempt = 1
        while True:
            try:
                response = await self._send(op, payload)
            except LaunchwrightError as error:
                if error.code != f"{self._area}.unavailable":
                    raise
                if attempt < self._cfg.max_attempts:
                    attempt += 1
                    continue
                cause = error.__cause__ or error
                raise aws_error(self._driver, label, key, type(cause).__name__) from cause
            if response.is_success:
                answer: dict[str, Any] = response.json()
                return answer
            name = error_name(response)
            if name == not_found:
                return None
            retry = name in TRANSIENT_ERRORS or response.status_code >= 500
            if not retry or attempt >= self._cfg.max_attempts:
                raise aws_error(self._driver, label, key, name)
            attempt += 1

    async def close(self) -> None:
        await self._client.aclose()

    async def _region_name(self) -> str:
        return self._region if isinstance(self._region, str) else await self._region()

    async def _send(self, op: str, payload: dict[str, Any]) -> httpx.Response:
        region = await self._region_name()
        creds = await self._credentials()
        url = httpx.URL(self._cfg.endpoint or f"https://{self._service}.{region}.amazonaws.com/")
        body = json.dumps(payload, separators=(",", ":")).encode()
        headers = {
            "host": url.netloc.decode("ascii"),
            "content-type": "application/x-amz-json-1.1",
            "x-amz-date": self._clock.now().strftime("%Y%m%dT%H%M%SZ"),
            "x-amz-target": f"{self._target}.{op}",
        }
        if creds.session_token:
            headers["x-amz-security-token"] = creds.session_token
        target = SignTarget(region, self._service, headers["x-amz-date"])
        query = url.query.decode("ascii")
        headers["authorization"] = authorization(
            "POST", url.path, query, headers, body, creds, target
        )
        call = ProviderCall(str(url), method="POST", headers=headers, body=body)
        options = ProviderOptions(
            area=self._area,
            supplier=self._driver,
            what=op,
            allow=_ANY_STATUS,
            expect="raw",
            timeout_ms=int(self._cfg.timeout_seconds * 1000),
        )
        answer = await provider_request_async(client_send(self._client), call, options)
        response: httpx.Response = answer.body
        return response
