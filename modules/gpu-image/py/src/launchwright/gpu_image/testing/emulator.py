"""``DockerEmulator``: a ``Runner`` that answers the argv of the ``cli`` driver from memory.

It gives the output formats and the error texts of the ``docker`` CLI, so the ``cli`` driver
runs its contract suite and its parsers without Docker.
"""

from __future__ import annotations

import hashlib
import io
import json
import tarfile
from collections.abc import Callable, Iterator, Mapping, Sequence
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path

from launchwright.gpu_image.drivers.docker.cli import RunResult, Stream
from launchwright.gpu_image.drivers.docker.contract import BuildRequest, ImageFile, split_ref
from launchwright.gpu_image.drivers.docker.fake import DEFAULT_FILES
from launchwright.gpu_image.testing.containers import EmulatedContainers

ROOT_DIR = "/var/lib/docker"


@dataclass
class EmulatedImage:
    id: str
    files: list[ImageFile]
    created: str
    labels: dict[str, str] = field(default_factory=dict)

    @property
    def size(self) -> int:
        return sum(file.size for file in self.files)


class DockerEmulator:
    """Local images, one registry and the containers that use images, in memory.

    ``containers`` answers the container calls per ``DOCKER_HOST``.
    """

    def __init__(
        self, *, build_files: Callable[[BuildRequest], list[ImageFile]] | None = None
    ) -> None:
        self.local: dict[str, EmulatedImage] = {}
        self.registry: dict[str, EmulatedImage] = {}
        self.used: set[str] = set()
        self.calls: list[list[str]] = []
        self.containers = EmulatedContainers()
        self._build_files = build_files
        self._ticks = 0

    def _image(self, seed: str, files: list[ImageFile], labels: dict[str, str]) -> EmulatedImage:
        self._ticks += 1
        digest = hashlib.sha256(f"{seed}\n{self._ticks}".encode()).hexdigest()
        created = f"2026-11-01T00:{self._ticks // 60:02d}:{self._ticks % 60:02d}.123456789Z"
        return EmulatedImage(f"sha256:{digest}", list(files), created, labels)

    def seed(self, ref: str, files: list[ImageFile] | None = None, *, remote: bool = False) -> None:
        split_ref(ref)
        image = self._image(ref, list(DEFAULT_FILES if files is None else files), {})
        (self.registry if remote else self.local)[ref] = image

    def run(
        self,
        argv: Sequence[str],
        *,
        echo: bool = False,
        env: Mapping[str, str] | None = None,
        stdin: bytes | None = None,
        timeout: float | None = None,
    ) -> RunResult:
        self.calls.append(list(argv))
        args = list(argv[1:])
        answer = self.containers.answer(args, env, stdin)
        if answer is not None:
            return answer
        match args:
            case ["build", *rest]:
                return self._build(rest)
            case ["image", "push", ref]:
                if ref not in self.local:
                    return _fail(f"An image does not exist locally with the tag: {ref}")
                self.registry[ref] = self.local[ref]
                return _ok(f"The push refers to repository [{split_ref(ref)[0]}]\n")
            case ["image", "pull", ref]:
                if ref not in self.registry:
                    return _fail(
                        f"Error response from daemon: manifest for {ref} not found: "
                        "manifest unknown: manifest unknown"
                    )
                self.local[ref] = self.registry[ref]
                return _ok(f"Status: Downloaded newer image for {ref}\n{ref}\n")
            case ["image", "tag", source, target]:
                if source not in self.local:
                    return _fail(f"Error response from daemon: No such image: {source}")
                self.local[target] = self.local[source]
                return _ok("")
            case ["image", "ls", "--format", "{{.Repository}}:{{.Tag}}", repository]:
                lines = [ref for ref in self.local if split_ref(ref)[0] == repository]
                return _ok("".join(f"{line}\n" for line in sorted(lines)))
            case ["image", "inspect", *refs]:
                return self._inspect(refs)
            case ["image", "rm", ref]:
                if ref not in self.local:
                    return _fail(f"Error response from daemon: No such image: {ref}")
                if ref in self.used:
                    return _fail(
                        "Error response from daemon: conflict: unable to remove repository "
                        f'reference "{ref}" (must force) - container 0f1e2d3c4b5a is using its '
                        f"referenced image {self.local[ref].id[7:19]}"
                    )
                del self.local[ref]
                return _ok(f"Untagged: {ref}\n")
            case ["info", "--format", "{{.DockerRootDir}}"]:
                return _ok(f"{ROOT_DIR}\n")
            case ["manifest", "inspect", "-v", ref]:
                return self._manifest(ref)
        return RunResult(125, b"", f"unknown command: {' '.join(args)}\n".encode())

    @contextmanager
    def stream(self, argv: Sequence[str]) -> Iterator[Stream]:
        self.calls.append(list(argv))
        args = list(argv[1:])
        if len(args) == 3 and args[:2] == ["image", "save"] and args[2] in self.local:
            stream = Stream(io.BytesIO(saved_image(self.local[args[2]].files)))
            yield stream
            stream.code = 0
            return
        stream = Stream(io.BytesIO(b""))
        yield stream
        stream.code = 1
        stream.stderr = f"Error response from daemon: No such image: {args[-1]}\n".encode()

    def _build(self, rest: list[str]) -> RunResult:
        tags: list[str] = []
        labels: dict[str, str] = {}
        build_args: dict[str, str] = {}
        target: str | None = None
        dockerfile = ""
        cache_from: list[str] = []
        cache_to: list[str] = []
        index = 0
        while index < len(rest) - 1:
            flag, value = rest[index], rest[index + 1]
            if flag == "--load":
                index += 1
                continue
            if flag == "--cache-from":
                cache_from.append(value)
            elif flag == "--cache-to":
                cache_to.append(value)
            elif flag == "--tag":
                tags.append(value)
            elif flag == "--file":
                dockerfile = value
            elif flag == "--target":
                target = value
            elif flag == "--label":
                key, _, text = value.partition("=")
                labels[key] = text
            elif flag == "--build-arg":
                key, _, text = value.partition("=")
                build_args[key] = text
            else:
                return RunResult(125, b"", f"unknown flag: {flag}\n".encode())
            index += 2
        context = Path(rest[-1])
        if not context.is_dir():
            return _fail(f"unable to prepare context: path {context} not found")
        if not Path(dockerfile).is_file():
            return _fail(f"failed to read dockerfile: open {dockerfile}: no such file or directory")
        request = BuildRequest(
            context,
            Path(dockerfile),
            tuple(tags),
            target,
            build_args,
            labels,
            tuple(cache_from),
            tuple(cache_to),
        )
        files = self._build_files(request) if self._build_files else list(DEFAULT_FILES)
        image = self._image(",".join(tags), files, labels)
        for ref in tags:
            self.local[ref] = image
        return _ok(f"naming to {tags[0]} done\n")

    def _inspect(self, refs: list[str]) -> RunResult:
        found = []
        missing = []
        for ref in refs:
            image = self.local.get(ref)
            if image is None:
                missing.append(ref)
                continue
            tags = sorted(r for r, i in self.local.items() if i.id == image.id)
            found.append(
                {
                    "Id": image.id,
                    "RepoTags": tags,
                    "RepoDigests": [],
                    "Created": image.created,
                    "Size": image.size,
                    "Config": {"Labels": image.labels or None},
                }
            )
        body = json.dumps(found, indent=4) + "\n"
        if missing:
            errors = "".join(f"Error: No such image: {ref}\n" for ref in missing)
            return RunResult(1, body.encode(), errors.encode())
        return _ok(body)

    def _manifest(self, ref: str) -> RunResult:
        image = self.registry.get(ref)
        if image is None:
            return _fail(f"no such manifest: {ref}")
        layers: dict[str, int] = {}
        for file in image.files:
            layers[file.layer] = layers.get(file.layer, 0) + file.size
        body = {
            "Ref": ref,
            "Descriptor": {
                "mediaType": "application/vnd.oci.image.manifest.v1+json",
                "digest": image.id,
                "size": 1024,
                "platform": {"architecture": "amd64", "os": "linux"},
            },
            "OCIManifest": {
                "schemaVersion": 2,
                "mediaType": "application/vnd.oci.image.manifest.v1+json",
                "config": {"mediaType": "application/vnd.oci.image.config.v1+json", "size": 512},
                "layers": [
                    {"mediaType": "application/vnd.oci.image.layer.v1.tar+gzip", "size": size // 3}
                    for size in layers.values()
                ],
            },
        }
        return _ok(json.dumps(body, indent=8) + "\n")


def _ok(text: str) -> RunResult:
    return RunResult(0, text.encode(), b"")


def _fail(text: str) -> RunResult:
    return RunResult(1, b"", f"{text}\n".encode())


def saved_image(files: Sequence[ImageFile]) -> bytes:
    """The bytes of a ``docker image save`` tar in the OCI layout: one blob per layer.

    Each file holds ``ImageFile.size`` zero bytes, so keep the sizes of a test small.
    """
    layers: dict[str, list[ImageFile]] = {}
    for file in files:
        layers.setdefault(file.layer, []).append(file)
    out = io.BytesIO()
    with tarfile.open(fileobj=out, mode="w", format=tarfile.PAX_FORMAT) as outer:
        index: dict[str, object] = {"schemaVersion": 2, "manifests": []}
        _add(outer, "oci-layout", b'{"imageLayoutVersion": "1.0.0"}')
        _add(outer, "blobs/sha256/" + "c" * 64, b'{"architecture": "amd64", "os": "linux"}')
        for name, members in layers.items():
            layer = io.BytesIO()
            with tarfile.open(fileobj=layer, mode="w", format=tarfile.PAX_FORMAT) as inner:
                for file in members:
                    _add(inner, file.path, b"\0" * file.size)
            digest = hashlib.sha256(name.encode()).hexdigest()
            _add(outer, f"blobs/sha256/{digest}", layer.getvalue())
        _add(outer, "index.json", json.dumps(index).encode())
        _add(outer, "manifest.json", b"[]")
    return out.getvalue()


def _add(archive: tarfile.TarFile, name: str, data: bytes) -> None:
    info = tarfile.TarInfo(name)
    info.size = len(data)
    archive.addfile(info, io.BytesIO(data))
