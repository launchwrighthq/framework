"""The ``fake`` docker driver: local images, one registry and containers in memory, for tests."""

from __future__ import annotations

import hashlib
import itertools
from collections.abc import Callable, Iterator, Mapping
from dataclasses import dataclass, field, replace
from datetime import UTC, datetime, timedelta
from typing import Any

from launchwright.kernel import BaseDriver

from .contract import (
    DOCKER_SPEC_VERSION,
    BuildRequest,
    Container,
    ImageFile,
    ImageInfo,
    RunSpec,
    cache_refs,
    in_use,
    not_found,
    split_ref,
    tags_of,
)

#: The files of an image that a build makes when no ``build_files`` hook is given.
DEFAULT_FILES = (ImageFile("layer-0", "etc/os-release", 382), ImageFile("layer-1", "app/run", 64))


@dataclass
class FakeImage:
    """One image: an id, its files, its sizes and its labels."""

    id: str
    files: list[ImageFile]
    created: datetime
    labels: dict[str, str] = field(default_factory=dict)
    #: The compressed size in a registry. The fake uses a third of the unpacked size.
    compressed: int = 0

    @property
    def size(self) -> int:
        return sum(file.size for file in self.files)


@dataclass
class FakeRun:
    """One ``run`` call: the docker host and the spec."""

    host: str | None
    spec: RunSpec


class FakeDockerClient(BaseDriver):
    """Images by reference in ``local`` and ``registry``. ``calls`` records each image call.

    ``build_files`` gives the files of a build. ``free`` is the answer of ``disk_free``.
    ``used`` holds the references a container uses, so ``remove`` refuses them.
    ``containers`` holds the containers per docker host, ``runs`` each ``RunSpec`` in order and
    ``logins`` each registry login without its password.
    """

    def __init__(
        self,
        cfg: Mapping[str, Any] | None = None,
        *,
        build_files: Callable[[BuildRequest], list[ImageFile]] | None = None,
        free: int = 500 * 1024**3,
        clock: Callable[[], datetime] | None = None,
    ) -> None:
        super().__init__("fake", DOCKER_SPEC_VERSION, [])
        self.local: dict[str, FakeImage] = {}
        self.registry: dict[str, FakeImage] = {}
        self.used: set[str] = set()
        self.calls: list[tuple[str, ...]] = []
        self.free = free
        self.containers: dict[str | None, list[Container]] = {}
        self.runs: list[FakeRun] = []
        self.logins: list[tuple[str | None, str, str]] = []
        self._container_ids = itertools.count(1)
        self._build_files = build_files
        self._start = datetime(2026, 11, 1, tzinfo=UTC)
        self._ticks = 0
        self._clock = clock

    def _now(self) -> datetime:
        if self._clock is not None:
            return self._clock()
        self._ticks += 1
        return self._start + timedelta(seconds=self._ticks)

    def seed(
        self,
        ref: str,
        files: list[ImageFile] | None = None,
        *,
        remote: bool = False,
        labels: Mapping[str, str] | None = None,
        compressed: int | None = None,
    ) -> FakeImage:
        """Put an image into ``local`` (or ``registry`` with ``remote``) without a recorded call."""
        split_ref(ref)
        body = list(DEFAULT_FILES if files is None else files)
        image = FakeImage(
            id=_image_id(ref, body, self._ticks),
            files=body,
            created=self._now(),
            labels=dict(labels or {}),
        )
        image.compressed = compressed if compressed is not None else max(1, image.size // 3)
        (self.registry if remote else self.local)[ref] = image
        return image

    def build(self, request: BuildRequest) -> None:
        tags = tags_of(request)
        cache_refs(request)
        self.calls.append(("build", *tags, request.target or ""))
        files = self._build_files(request) if self._build_files else list(DEFAULT_FILES)
        image = FakeImage(
            id=_image_id(",".join(tags), files, self._ticks),
            files=files,
            created=self._now(),
            labels=dict(request.labels),
        )
        image.compressed = max(1, image.size // 3)
        for ref in tags:
            self.local[ref] = image

    def push(self, ref: str) -> None:
        self.calls.append(("push", ref))
        split_ref(ref)
        image = self.local.get(ref)
        if image is None:
            raise not_found(ref, self.name)
        self.registry[ref] = image

    def pull(self, ref: str) -> None:
        self.calls.append(("pull", ref))
        split_ref(ref)
        image = self.registry.get(ref)
        if image is None:
            raise not_found(ref, self.name)
        self.local[ref] = image

    def tag(self, source: str, target: str) -> None:
        self.calls.append(("tag", source, target))
        split_ref(target)
        image = self.local.get(source)
        if image is None:
            raise not_found(source, self.name)
        self.local[target] = image

    def images(self, repository: str) -> list[ImageInfo]:
        self.calls.append(("images", repository))
        rows = []
        for ref in self.local:
            if split_ref(ref)[0] == repository:
                found = self._info(ref)
                if found is not None:
                    rows.append(found)
        return rows

    def remove(self, ref: str) -> bool:
        self.calls.append(("remove", ref))
        if ref not in self.local:
            return False
        if ref in self.used:
            raise in_use(ref, self.name)
        del self.local[ref]
        return True

    def inspect(self, ref: str) -> ImageInfo | None:
        self.calls.append(("inspect", ref))
        return self._info(ref)

    def disk_free(self) -> int:
        self.calls.append(("disk_free",))
        return self.free

    def compressed_size(self, ref: str) -> int:
        self.calls.append(("compressed_size", ref))
        image = self.registry.get(ref)
        if image is None:
            raise not_found(ref, self.name)
        return image.compressed

    def files(self, ref: str) -> Iterator[ImageFile]:
        self.calls.append(("files", ref))
        image = self.local.get(ref)
        if image is None:
            raise not_found(ref, self.name)
        return iter(list(image.files))

    def run(self, spec: RunSpec, *, host: str | None = None) -> str:
        container_id = hashlib.sha256(str(next(self._container_ids)).encode()).hexdigest()
        self.runs.append(FakeRun(host, spec))
        self.containers.setdefault(host, []).append(
            Container(container_id, spec.name, "running", dict(spec.labels))
        )
        return container_id

    def ps(self, label: str, *, host: str | None = None) -> list[Container]:
        return [c for c in self.containers.get(host, []) if label in c.labels]

    def rm(self, container_id: str, *, host: str | None = None) -> bool:
        held = self.containers.get(host, [])
        kept = [c for c in held if not c.id.startswith(container_id)]
        self.containers[host] = kept
        return len(kept) != len(held)

    def logs(self, container_id: str, tail: int, *, host: str | None = None) -> str:
        return f"container {container_id[:12]}\n"

    def version(self, *, host: str | None = None) -> str:
        return "28.0.0"

    def login(
        self, server: str, username: str, password: str, *, host: str | None = None
    ) -> None:
        self.logins.append((host, server, username))

    def set_state(self, container_id: str, state: str, *, host: str | None = None) -> None:
        """Give one container a docker state, for example ``exited``."""
        self.containers[host] = [
            replace(c, state=state) if c.id.startswith(container_id) else c
            for c in self.containers.get(host, [])
        ]

    def _info(self, ref: str) -> ImageInfo | None:
        image = self.local.get(ref)
        if image is None:
            return None
        repository, tag = split_ref(ref)
        return ImageInfo(
            ref=ref,
            repository=repository,
            tag=tag,
            id=image.id,
            size=image.size,
            created=image.created,
            labels=dict(image.labels),
        )


def _image_id(seed: str, files: list[ImageFile], tick: int) -> str:
    body = "\n".join(f"{f.layer} {f.size} {f.path}" for f in files)
    return "sha256:" + hashlib.sha256(f"{seed}\n{tick}\n{body}".encode()).hexdigest()
