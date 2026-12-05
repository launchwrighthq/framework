"""The ``instance`` store driver: the role credentials of an EC2 instance or an ECS task."""

from datetime import timedelta
from typing import Any, Literal

import httpx
from launchwright.kernel import BaseDriver, Clock, LaunchwrightError, SystemClock
from launchwright.secrets.drivers.store.aws_secrets_manager import AwsSecretsManagerDriver
from launchwright.secrets.drivers.store.aws_ssm import AwsSsmDriver
from launchwright.secrets.drivers.store.contract import STORE_SPEC_VERSION
from launchwright.secrets.services.aws import AwsAccess
from launchwright.secrets.services.instance_credentials import (
    REFRESH,
    InstanceCredentialOptions,
    InstanceMetadata,
    instance_credentials,
    instance_region,
)
from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel


class InstanceConfig(BaseModel):
    """The keys that the instance driver reads itself. Every other key goes to the store."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="allow")

    store: Literal["aws-secrets-manager", "aws-ssm"]
    source: Literal["auto", "imds", "ecs"] = "auto"
    imds_endpoint: str = "http://169.254.169.254"
    ecs_endpoint: str = "http://169.254.170.2"
    ecs_relative_uri: str | None = Field(default=None, pattern=r"^/")
    """The value of AWS_CONTAINER_CREDENTIALS_RELATIVE_URI in the task."""
    ecs_full_uri: str | None = None
    ecs_auth_token: str | None = Field(default=None, min_length=1)
    timeout_ms: int = Field(default=1000, ge=1)
    refresh_ms: int = Field(default=int(REFRESH.total_seconds() * 1000), ge=0)
    """The time before expiry at which the driver fetches new role credentials."""
    region: str | None = Field(default=None, min_length=1)
    """Required with ``ecs``. With ``imds``, the instance region is the default."""


def _options(c: InstanceConfig) -> InstanceCredentialOptions:
    source: Literal["imds", "ecs"]
    if c.source == "auto":
        source = "ecs" if c.ecs_relative_uri or c.ecs_full_uri else "imds"
    else:
        source = c.source
    if source == "ecs" and not c.ecs_relative_uri and not c.ecs_full_uri:
        raise LaunchwrightError(
            "secrets.instance.ecs",
            "instance: source ecs needs ecsRelativeUri or ecsFullUri",
            context={"key": "ecsRelativeUri"},
        )
    if source == "ecs" and not c.region:
        raise LaunchwrightError(
            "secrets.instance.region",
            "instance: source ecs needs the key region",
            context={"key": "region"},
        )
    return InstanceCredentialOptions(
        source=source,
        imds_endpoint=c.imds_endpoint.rstrip("/"),
        ecs_endpoint=c.ecs_endpoint.rstrip("/"),
        timeout=c.timeout_ms / 1000,
        ecs_relative_uri=c.ecs_relative_uri,
        ecs_full_uri=c.ecs_full_uri,
        ecs_auth_token=c.ecs_auth_token,
    )


class InstanceSecretsDriver(BaseDriver):
    """Gives each call to an ``aws-secrets-manager`` or ``aws-ssm`` driver that signs with the
    role credentials. Its capabilities are those of that store. ``client`` serves both the
    metadata calls and the store calls."""

    def __init__(
        self,
        cfg: dict[str, Any],
        *,
        client: httpx.AsyncClient | None = None,
        clock: Clock | None = None,
    ) -> None:
        c = InstanceConfig.model_validate(cfg)
        clock = clock or SystemClock()
        self._metadata = InstanceMetadata(_options(c), client)
        access = AwsAccess(
            instance_credentials(self._metadata, clock, timedelta(milliseconds=c.refresh_ms)),
            c.region or instance_region(self._metadata),
        )
        rest = dict(c.model_extra or {})
        store_type = AwsSsmDriver if c.store == "aws-ssm" else AwsSecretsManagerDriver
        self._store = store_type(rest, access, client=client, clock=clock)
        super().__init__("instance", STORE_SPEC_VERSION, self._store.capabilities)

    async def get(self, key: str) -> str | None:
        return await self._store.get(key)

    async def list(self, prefix: str) -> list[str]:
        return await self._store.list(prefix)

    async def close(self) -> None:
        await self._store.close()
        await self._metadata.close()
