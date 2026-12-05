"""Settings section ``gpu-image`` of launchwright-gpu-image."""

from __future__ import annotations

from typing import Any

from launchwright.gpu_image.drivers.docker.contract import assert_repository
from launchwright.gpu_image.services.guard import DEFAULT_SOURCE_ROOTS, DEFAULT_THRESHOLD
from launchwright.gpu_image.services.overlay import DEFAULT_HEALTH_SECONDS
from launchwright.gpu_image.services.pull import DEFAULT_FLOOR
from launchwright.gpu_image.services.recipes import relative_path
from launchwright.kernel import LaunchwrightError
from launchwright.storage import assert_prefix
from pydantic import BaseModel, ConfigDict, Field, field_validator


class DockerSettings(BaseModel):
    """The docker driver: ``default`` names it, ``drivers.<name>`` holds its config."""

    model_config = ConfigDict(extra="forbid")

    default: str = Field(default="cli", min_length=1)
    drivers: dict[str, dict[str, Any]] = {}


class GuardSettings(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    #: ``.bin``, ``.pth``, ``.onnx`` and similar files above this size are weights.
    threshold_bytes: int = Field(default=DEFAULT_THRESHOLD, alias="thresholdBytes", ge=0)
    #: Path prefixes that hold only project code. No ``.py`` there in an untrusted image.
    source_roots: list[str] = Field(default=list(DEFAULT_SOURCE_ROOTS), alias="sourceRoots")
    #: Project packages. No ``.py`` of them in any ``site-packages`` of an untrusted image.
    app_packages: list[str] = Field(default=[], alias="appPackages")
    #: Absolute path globs that the guard accepts.
    allow: list[str] = []

    @field_validator("source_roots")
    @classmethod
    def _roots(cls, value: list[str]) -> list[str]:
        return [item.lstrip("/") for item in value]


class OverlaySettings(BaseModel):
    """Where overlays go: a storage driver and a key prefix."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    #: The storage driver. None uses the default driver of the ``storage`` section.
    driver: str | None = Field(default=None, min_length=1)
    prefix: str = Field(default="gpu-overlays", min_length=1)
    #: Ship ``.pyc`` of this interpreter instead of ``.py``. Needed for an untrusted target.
    bytecode: bool = False

    @field_validator("prefix")
    @classmethod
    def _prefix(cls, value: str) -> str:
        body = value.rstrip("/")
        try:
            assert_prefix(f"{body}/", non_empty=True)
        except LaunchwrightError as error:
            raise ValueError(f"'{value}' is not a valid storage key prefix") from error
        return body


class HostSettings(BaseModel):
    """The release folders on a GPU host."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    root: str = Field(default="/opt/lw", min_length=1)
    health_seconds: float = Field(default=DEFAULT_HEALTH_SECONDS, alias="healthSeconds", gt=0)


class HostBrokerSettings(BaseModel):
    """The gpu broker of a host with no ``[storage]`` table. ``update --host`` asks it for a
    presigned URL of the overlay. ``token`` is the host token, a secret."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    url: str = Field(min_length=1, pattern=r"^https?://")
    token: str = Field(min_length=1, repr=False)


class GpuImageSettings(BaseModel):
    """The recipes, the repository, the pull rules, the guard and the overlay of a project."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    #: The image repository. A target's image goes to ``<repository>-<target>``.
    repository: str = Field(min_length=1)
    #: The project root: the build context and the root of the code paths.
    root: str = Field(default=".", min_length=1)
    #: The recipe folder, relative to ``root``.
    recipes: str = Field(default="gpu", min_length=1)
    #: The code half of the tag: these paths, relative to ``root``.
    code: list[str] = Field(default=["src"], min_length=1)
    docker: DockerSettings = DockerSettings()
    #: A pull needs this many times the compressed image size free.
    disk_floor: float = Field(default=DEFAULT_FLOOR, alias="diskFloor", ge=1)
    #: Older tags of each kind that prune keeps.
    keep: int = Field(default=1, ge=0, le=20)
    #: After a pull, the image also gets this tag. None gives no tag.
    local_tag: str | None = Field(
        default="current", alias="localTag", pattern=r"^[a-z][a-z0-9_.-]*$"
    )
    lock_file: str = Field(default=".lw/gpu-image/pull.lock", alias="lockFile", min_length=1)
    #: The ``weights.lock`` that service versions read, relative to ``root``.
    weights_lock: str = Field(default="weights.lock", alias="weightsLock", min_length=1)
    #: Where rendered Dockerfiles go, relative to ``root``.
    out: str = Field(default=".lw/gpu-image", min_length=1)
    guard: GuardSettings = GuardSettings()
    overlay: OverlaySettings = OverlaySettings()
    host: HostSettings = HostSettings()
    #: The broker that signs the overlay URL of a host with no ``[storage]`` table.
    broker: HostBrokerSettings | None = None

    @field_validator("repository")
    @classmethod
    def _repository(cls, value: str) -> str:
        try:
            return assert_repository(value)
        except LaunchwrightError as error:
            raise ValueError(error.message) from error

    @field_validator("recipes", "out", "weights_lock")
    @classmethod
    def _relative(cls, value: str) -> str:
        return relative_path(value)

    @field_validator("code")
    @classmethod
    def _code(cls, value: list[str]) -> list[str]:
        return [relative_path(item) for item in value]

    @field_validator("local_tag")
    @classmethod
    def _local_tag(cls, value: str | None) -> str | None:
        if value is not None and (value.startswith(("img-", "base-"))):
            raise ValueError("must not start with img- or base-")
        return value
