"""Settings section ``gpu-image`` of launchwright-gpu-image."""

from __future__ import annotations

import re
from collections.abc import Mapping
from typing import Annotated, Any, Literal

from launchwright.gpu_image.drivers.docker.contract import assert_repository
from launchwright.gpu_image.services.guard import DEFAULT_SOURCE_ROOTS, DEFAULT_THRESHOLD
from launchwright.gpu_image.services.overlay import DEFAULT_HEALTH_SECONDS
from launchwright.gpu_image.services.pull import DEFAULT_FLOOR
from launchwright.gpu_image.services.recipes import relative_path
from launchwright.kernel import LaunchwrightError, SectionModel
from launchwright.storage import config_prefix
from pydantic import ConfigDict, Field, field_validator

#: Seconds between two runs of the health command of ``update --host``.
HEALTH_INTERVAL = 2.0
#: Seconds that the restart command of ``update --host`` may take.
RESTART_TIMEOUT = 300.0


class DockerSettings(SectionModel):
    """The docker driver: ``default`` names it, ``drivers.<name>`` holds its config."""

    model_config = ConfigDict(extra="forbid")

    default: str = Field(default="cli", min_length=1)
    drivers: dict[str, dict[str, Any]] = {}


class GuardSettings(SectionModel):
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


class OverlaySettings(SectionModel):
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
        return config_prefix(value)


class HostSettings(SectionModel):
    """The release folders on a GPU host."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    root: str = Field(default="/opt/lw", min_length=1)
    health_seconds: float = Field(default=DEFAULT_HEALTH_SECONDS, alias="healthSeconds", gt=0)
    #: The pause between two runs of the health command of ``update --host``.
    health_interval_seconds: float = Field(
        default=HEALTH_INTERVAL, alias="healthIntervalSeconds", gt=0
    )
    #: The time that the restart command of ``update --host`` may take.
    restart_seconds: float = Field(default=RESTART_TIMEOUT, alias="restartSeconds", gt=0)


class TokenEnv(SectionModel):
    """A value that the process env holds: ``token = { env = "LW_GPU_HOST_TOKEN" }``."""

    model_config = ConfigDict(extra="forbid")

    env: str = Field(pattern=r"^[A-Za-z_][A-Za-z0-9_]*$")


BROKER_URL = re.compile(r"^https?://")


class HostBrokerSettings(SectionModel):
    """The gpu broker that signs the overlay URL of a host. ``update --host`` asks it for a
    presigned URL of the overlay. ``url`` and ``token`` are the text, or the env key that holds
    it, so one config file serves hosts with different brokers and tokens. ``token`` is the host
    token, a secret."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    url: Annotated[str, Field(pattern=BROKER_URL.pattern)] | TokenEnv
    token: Annotated[str, Field(min_length=1)] | TokenEnv = Field(repr=False)
    #: ``without-storage``: only a config with no ``[storage]`` table takes the overlay through
    #: the broker. ``always``: ``update --host`` takes it through the broker with that table too.
    use: Literal["without-storage", "always"] = "without-storage"

    def broker_url(self, env: Mapping[str, str]) -> str:
        """The broker URL: the text of ``url``, or the value of its env key in ``env``. Raise
        ``gpu-image.broker.url`` when the key is not set, is empty or holds no ``http`` or
        ``https`` URL. The error names the key only."""
        if isinstance(self.url, str):
            return self.url
        name = self.url.env
        value = env.get(name, "").strip()
        if not BROKER_URL.match(value):
            raise LaunchwrightError(
                "gpu-image.broker.url",
                f"the variable {name} of gpu-image.broker.url is not set or holds no "
                "http or https URL",
                context={"variable": name},
            )
        return value

    def host_token(self, env: Mapping[str, str]) -> str:
        """The host token: the text of ``token``, or the value of its env key in ``env``. Raise
        ``gpu-image.broker.token`` when the key is not set or is empty. The error names the key
        only."""
        if isinstance(self.token, str):
            return self.token
        name = self.token.env
        value = env.get(name, "").strip()
        if not value:
            raise LaunchwrightError(
                "gpu-image.broker.token",
                f"the variable {name} of gpu-image.broker.token is not set or is empty",
                context={"variable": name},
            )
        return value


class GpuImageSettings(SectionModel):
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
    #: The broker that signs the overlay URL of a host: one with no ``[storage]`` table, or
    #: every host when ``use`` is ``always``.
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
