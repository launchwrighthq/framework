"""Settings section ``weights`` of launchwright-weights."""

from __future__ import annotations

import base64
import binascii

from launchwright.kernel import LaunchwrightError
from launchwright.storage import assert_prefix
from pydantic import BaseModel, ConfigDict, Field, field_validator


class MirrorSettings(BaseModel):
    """The mirror: a storage driver that keeps a copy of each blob at ``<prefix>/sha256/<hex>``."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    #: The storage driver name. None uses the default driver of the ``storage`` section.
    driver: str | None = Field(default=None, min_length=1)
    prefix: str = Field(default="weights", min_length=1)
    #: Put a blob that came from a URL into the mirror when the mirror does not hold it.
    write_back: bool = Field(default=True, alias="writeBack")
    #: Read the mirror through a presigned GET (streamed, resumable) instead of ``driver.get``.
    presign: bool = False
    presign_seconds: int = Field(default=3600, alias="presignSeconds", ge=60, le=604800)

    @field_validator("prefix")
    @classmethod
    def _prefix(cls, value: str) -> str:
        body = value.rstrip("/")
        try:
            assert_prefix(f"{body}/sha256/", non_empty=True)
        except LaunchwrightError as error:
            raise ValueError(f"'{value}' is not a valid storage key prefix") from error
        return body


class BrokerSettings(BaseModel):
    """The gpu broker that signs weight URLs for a host with no storage key."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    url: str = Field(min_length=1, pattern=r"^https?://")
    #: The base64 Ed25519 public keys of the broker signer. More than one allows a key rotation.
    public_keys: list[str] = Field(alias="publicKeys", min_length=1)
    #: Put a blob that came from a URL back into the store through the broker.
    write_back: bool = Field(default=True, alias="writeBack")

    @field_validator("public_keys")
    @classmethod
    def _keys(cls, value: list[str]) -> list[str]:
        for key in value:
            try:
                raw = base64.b64decode(key, validate=True)
            except (binascii.Error, ValueError) as error:
                raise ValueError("a broker public key is not base64") from error
            if len(raw) != 32:
                raise ValueError(f"a broker public key has {len(raw)} bytes, not 32")
        return value


class WeightsSettings(BaseModel):
    """The cache root, the lock file, the fetch limits and the optional mirror."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    root: str = Field(default=".lw/weights", min_length=1)
    lock: str = Field(default="weights.lock", min_length=1)
    #: Hash each cached blob again before ``ensure`` gives it. false trusts the marker and the size.
    rehash: bool = True
    timeout_seconds: float = Field(default=600.0, alias="timeoutSeconds", gt=0)
    #: How many times one source may sign a URL again after a 403, a 410 or a broken transfer.
    refreshes: int = Field(default=2, ge=0, le=10)
    mirror: MirrorSettings | None = None
    broker: BrokerSettings | None = None
