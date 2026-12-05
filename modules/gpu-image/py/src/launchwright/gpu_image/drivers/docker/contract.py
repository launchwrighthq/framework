"""The ``docker`` driver kind: the calls the module makes to Docker.

Every Docker call of the module goes through ``DockerClient``: the image calls of this module and
the container calls of the ``gpu`` ``local-docker`` provider. The ``cli`` driver runs the
``docker`` binary. The ``fake`` driver keeps images and containers in memory. No test calls Docker.
"""

from __future__ import annotations

import re
from collections.abc import Iterator, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Literal, Protocol, runtime_checkable

from launchwright.kernel import Driver, LaunchwrightError

DOCKER_SPEC_VERSION = "2"

#: An image reference with a tag: ``<repository>:<tag>``. The repository may hold a registry host
#: with a port, so the tag is the part after the last ``:`` of the last path segment.
_TAG = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$")
_REPOSITORY = re.compile(r"^[a-z0-9]+([._-][a-z0-9]+)*(:[0-9]+)?(/[a-z0-9]+([._-]+[a-z0-9]+)*)*$")


@dataclass(frozen=True)
class ImageInfo:
    """One local image reference."""

    ref: str
    repository: str
    tag: str
    #: The image id, ``sha256:<hex>``. Two tags of one image have the same id.
    id: str
    #: The unpacked size in bytes.
    size: int
    created: datetime
    labels: Mapping[str, str] = field(default_factory=dict)


@dataclass(frozen=True)
class ImageFile:
    """One regular file of one layer of an image."""

    layer: str
    path: str
    size: int


@dataclass(frozen=True)
class BuildRequest:
    """One ``docker build``. ``context`` and ``dockerfile`` are paths on this machine."""

    context: Path
    dockerfile: Path
    tags: tuple[str, ...]
    target: str | None = None
    build_args: Mapping[str, str] = field(default_factory=dict)
    labels: Mapping[str, str] = field(default_factory=dict)
    #: BuildKit cache references, for example ``type=registry,ref=<repository>:buildcache``.
    cache_from: tuple[str, ...] = ()
    cache_to: tuple[str, ...] = ()


@dataclass(frozen=True)
class Container:
    """One container that ``ps`` lists."""

    id: str
    name: str
    #: The docker state: ``created``, ``running``, ``restarting``, ``paused``, ``exited``, ``dead``.
    state: str
    labels: Mapping[str, str] = field(default_factory=dict)


#: ``bridge`` is the default network of Docker. ``host`` shares the loopback of the machine.
type Network = Literal["bridge", "host"]


@dataclass(frozen=True)
class RunSpec:
    """One detached ``docker run``: an image, a command, labels, GPUs, volumes, env and network.

    An env value reaches the container through the env of the docker process, never through argv.
    """

    image: str
    name: str
    command: str
    gpus: str
    labels: Mapping[str, str]
    env: Mapping[str, str]
    volumes: Sequence[str] = ()
    network: Network = "bridge"


@runtime_checkable
class DockerClient(Driver, Protocol):
    """The Docker calls of the module. A missing image raises ``gpu-image.docker.not_found``."""

    def build(self, request: BuildRequest) -> None:
        """Build an image and give it every tag of the request.

        The image is in the local store after the build, also with a cache reference. Raise
        ``gpu-image.build.invalid`` for a cache reference that is empty or holds a line break.
        """
        ...

    def push(self, ref: str) -> None:
        """Push a local reference to its registry."""
        ...

    def pull(self, ref: str) -> None:
        """Pull a reference from its registry."""
        ...

    def tag(self, source: str, target: str) -> None:
        """Give the local image ``source`` the reference ``target``."""
        ...

    def images(self, repository: str) -> list[ImageInfo]:
        """Every tagged local image of one repository. The order is not fixed."""
        ...

    def remove(self, ref: str) -> bool:
        """Remove one local reference. False when it does not exist.

        Raise ``gpu-image.docker.in_use`` when a container uses the image.
        """
        ...

    def inspect(self, ref: str) -> ImageInfo | None:
        """One local reference, or None when it does not exist."""
        ...

    def disk_free(self) -> int:
        """The free bytes of the file system that holds the Docker images."""
        ...

    def compressed_size(self, ref: str) -> int:
        """The compressed size in the registry: the layers and the config of one platform."""
        ...

    def files(self, ref: str) -> Iterator[ImageFile]:
        """Every regular file of every layer of a local image. A deleted file still shows."""
        ...

    # The container calls take ``host``, a ``DOCKER_HOST`` value. None is the local daemon.

    def run(self, spec: RunSpec, *, host: str | None = None) -> str:
        """Start a detached container. Return its full id."""
        ...

    def ps(self, label: str, *, host: str | None = None) -> list[Container]:
        """Every container, also a stopped one, that has the label key ``label``."""
        ...

    def rm(self, container_id: str, *, host: str | None = None) -> bool:
        """Remove a container by force. False when it does not exist."""
        ...

    def logs(self, container_id: str, tail: int, *, host: str | None = None) -> str:
        """The last ``tail`` lines of the output of a container."""
        ...

    def version(self, *, host: str | None = None) -> str:
        """The version of the Docker server."""
        ...

    def login(
        self, server: str, username: str, password: str, *, host: str | None = None
    ) -> None:
        """Log the daemon in to a registry. The password never reaches argv."""
        ...


def split_ref(ref: str) -> tuple[str, str]:
    """``(repository, tag)`` of ``<repository>:<tag>``. Raise ``gpu-image.ref.invalid``."""
    head, slash, last = ref.rpartition("/")
    name, colon, tag = last.partition(":")
    repository = f"{head}{slash}{name}"
    if not colon or not _TAG.match(tag) or not _REPOSITORY.match(repository):
        raise LaunchwrightError(
            "gpu-image.ref.invalid",
            f"'{ref}' is not an image reference <repository>:<tag>",
            context={"ref": ref},
        )
    return repository, tag


def assert_repository(repository: str) -> str:
    """Raise ``gpu-image.ref.invalid`` unless ``repository`` is a repository without a tag."""
    if not _REPOSITORY.match(repository):
        raise LaunchwrightError(
            "gpu-image.ref.invalid",
            f"'{repository}' is not an image repository",
            context={"repository": repository},
        )
    return repository


def not_found(ref: str, driver: str) -> LaunchwrightError:
    """The error ``gpu-image.docker.not_found``."""
    return LaunchwrightError(
        "gpu-image.docker.not_found",
        f"docker driver '{driver}' finds no image '{ref}'",
        context={"ref": ref, "driver": driver},
    )


def in_use(ref: str, driver: str) -> LaunchwrightError:
    """The error ``gpu-image.docker.in_use``."""
    return LaunchwrightError(
        "gpu-image.docker.in_use",
        f"a container uses image '{ref}'",
        context={"ref": ref, "driver": driver},
    )


def tags_of(request: BuildRequest) -> Sequence[str]:
    """The tags of a build request, checked. A build needs one tag or more."""
    if not request.tags:
        raise LaunchwrightError("gpu-image.build.invalid", "a build needs one tag or more")
    for ref in request.tags:
        split_ref(ref)
    return request.tags


def cache_refs(request: BuildRequest) -> tuple[tuple[str, ...], tuple[str, ...]]:
    """``(cache_from, cache_to)`` of a build request, checked. Each one is one line of text."""
    for ref in (*request.cache_from, *request.cache_to):
        if not ref.strip() or "\n" in ref or "\r" in ref:
            raise LaunchwrightError(
                "gpu-image.build.invalid",
                "a cache reference must be one line and not empty",
            )
    return tuple(request.cache_from), tuple(request.cache_to)
