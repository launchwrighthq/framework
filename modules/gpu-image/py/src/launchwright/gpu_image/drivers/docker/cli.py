"""The ``cli`` docker driver: runs the ``docker`` binary in a subprocess.

A ``Runner`` starts the processes. ``ProcessRunner`` uses ``subprocess``. Tests give
``launchwright.gpu_image.testing.DockerEmulator``, which answers the same argv from memory.
A container call sets ``DOCKER_HOST`` per call, so ``ssh://user@host`` reaches a LAN machine with
the normal host key checks of the docker CLI.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import tarfile
import tempfile
import threading
from collections.abc import Callable, Iterator, Mapping, Sequence
from contextlib import AbstractContextManager, contextmanager
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import IO, Any, Protocol

from launchwright.kernel import BaseDriver, LaunchwrightError
from pydantic import BaseModel, ConfigDict, Field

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

#: Parts of a docker error that mean "no such image or manifest", in lower case.
NOT_FOUND = (
    "no such image",
    "manifest unknown",
    "no such manifest",
    "not found",
    "does not exist locally",
)
#: Parts of a docker error that mean "a container uses the image", in lower case.
IN_USE = ("is being used by", "is using its referenced image")
#: The last bytes of stderr that an error message keeps.
STDERR_TAIL = 600
#: Seconds that one container call may take, ``docker run`` with a remote host included.
CONTAINER_TIMEOUT = 120.0
#: Seconds that a local image call may take: ``image ls``, ``inspect``, ``tag``, ``rm``, ``info``.
CALL_TIMEOUT = 300.0
#: Seconds that a transfer may take: ``build``, ``image push``, ``image pull``, ``image save``.
#: A CUDA base image of 10 GB and more takes tens of minutes on a slow link.
TRANSFER_TIMEOUT = 14_400.0


@dataclass(frozen=True)
class RunResult:
    code: int
    stdout: bytes
    stderr: bytes


@dataclass
class Stream:
    """The stdout of a running process. ``code`` and ``stderr`` are set when the stream closes."""

    stdout: IO[bytes]
    code: int | None = None
    stderr: bytes = b""


class Runner(Protocol):
    """Starts one process per call."""

    def run(
        self,
        argv: Sequence[str],
        *,
        echo: bool = False,
        env: Mapping[str, str] | None = None,
        stdin: bytes | None = None,
        timeout: float | None = None,
    ) -> RunResult:
        """Run to the end. With ``echo`` the output goes to this terminal and is not captured.

        ``env`` is the whole env of the process; None keeps the env of this process. ``stdin``
        goes to the standard input. ``timeout`` is in seconds; None means ``CALL_TIMEOUT``.
        """
        ...

    def stream(self, argv: Sequence[str]) -> AbstractContextManager[Stream]:
        """Run with stdout as a stream."""
        ...


def _timeout(argv: Sequence[str], seconds: float) -> LaunchwrightError:
    return LaunchwrightError(
        "gpu-image.docker.timeout",
        f"{' '.join(argv[:2])} did not end in {seconds} seconds",
        context={"command": list(argv[:2]), "timeout": seconds},
    )


class ProcessRunner:
    """The ``Runner`` of the real ``docker`` binary.

    ``stream_timeout`` is the seconds that a stream may run. Past it the process is killed and
    the stream raises ``gpu-image.docker.timeout``.
    """

    def __init__(self, stream_timeout: float = TRANSFER_TIMEOUT) -> None:
        self.stream_timeout = stream_timeout

    def run(
        self,
        argv: Sequence[str],
        *,
        echo: bool = False,
        env: Mapping[str, str] | None = None,
        stdin: bytes | None = None,
        timeout: float | None = None,
    ) -> RunResult:
        limit = CALL_TIMEOUT if timeout is None else timeout
        try:
            done = subprocess.run(
                list(argv),
                input=b"" if stdin is None else stdin,
                capture_output=not echo,
                env=None if env is None else dict(env),
                timeout=limit,
                check=False,
            )
        except OSError as error:
            raise LaunchwrightError(
                "gpu-image.docker.missing",
                f"cannot start {argv[0]}",
                context={"binary": argv[0]},
            ) from error
        except subprocess.TimeoutExpired as error:
            raise _timeout(argv, limit) from error
        return RunResult(done.returncode, done.stdout or b"", done.stderr or b"")

    @contextmanager
    def stream(self, argv: Sequence[str]) -> Iterator[Stream]:
        with tempfile.TemporaryFile() as errors:
            try:
                process = subprocess.Popen(
                    list(argv), stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=errors
                )
            except OSError as error:
                raise LaunchwrightError(
                    "gpu-image.docker.missing",
                    f"cannot start {argv[0]}",
                    context={"binary": argv[0]},
                ) from error
            if process.stdout is None:
                raise LaunchwrightError("gpu-image.docker.failed", "the process has no stdout")
            stream = Stream(process.stdout)
            # A timer, not a deadline check: a stuck process blocks the read of its stdout.
            expired = threading.Event()

            def expire() -> None:
                expired.set()
                process.kill()

            watchdog = threading.Timer(self.stream_timeout, expire)
            watchdog.daemon = True
            watchdog.start()
            try:
                yield stream
            finally:
                process.stdout.close()
                stream.code = process.wait()
                watchdog.cancel()
                errors.seek(0)
                stream.stderr = errors.read()
            if expired.is_set():
                raise _timeout(argv, self.stream_timeout)


class DockerCliConfig(BaseModel):
    """The config of the ``cli`` driver: ``gpu-image.docker.drivers.cli``."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    binary: str = Field(default="docker", min_length=1)
    #: The platform whose manifest ``compressed_size`` reads from a manifest list.
    platform: str = Field(default="linux/amd64", pattern=r"^[a-z0-9]+/[a-z0-9]+(/[a-z0-9]+)?$")
    #: Show the output of build, push and pull on this terminal.
    echo: bool = False
    #: Seconds that one container call may take.
    container_timeout: float = Field(default=CONTAINER_TIMEOUT, alias="containerTimeout", gt=0)
    #: Seconds that a local image call may take.
    call_timeout: float = Field(default=CALL_TIMEOUT, alias="callTimeout", gt=0)
    #: Seconds that a build, a push, a pull or an image save may take.
    transfer_timeout: float = Field(default=TRANSFER_TIMEOUT, alias="transferTimeout", gt=0)


@dataclass
class _Failure:
    command: str
    result: RunResult
    refs: tuple[str, ...] = field(default_factory=tuple)


class CliDockerClient(BaseDriver):
    """Runs ``docker`` through a ``Runner``. ``disk_usage`` reads the free bytes of a path.

    ``env`` is the base env of each container call, for example only ``PATH`` and ``HOME``. None
    keeps the env of this process.
    """

    def __init__(
        self,
        cfg: Mapping[str, Any] | None = None,
        *,
        runner: Runner | None = None,
        disk_usage: Callable[[str], Any] = shutil.disk_usage,
        env: Mapping[str, str] | None = None,
    ) -> None:
        super().__init__("cli", DOCKER_SPEC_VERSION, [])
        self.config = DockerCliConfig.model_validate(dict(cfg or {}))
        self.runner: Runner = runner or ProcessRunner(self.config.transfer_timeout)
        self.env = None if env is None else dict(env)
        self._disk_usage = disk_usage

    def _argv(self, *args: str) -> list[str]:
        return [self.config.binary, *args]

    def _run(self, *args: str, echo: bool = False, timeout: float | None = None) -> RunResult:
        limit = self.config.call_timeout if timeout is None else timeout
        return self.runner.run(self._argv(*args), echo=echo, timeout=limit)

    def _transfer(self, *args: str) -> RunResult:
        """A build, push or pull: its output echoes when the config says so."""
        return self._run(*args, echo=self.config.echo, timeout=self.config.transfer_timeout)

    def _raise(self, failure: _Failure) -> LaunchwrightError:
        text = failure.result.stderr.decode("utf-8", "replace")
        lower = text.lower()
        ref = failure.refs[0] if failure.refs else ""
        if ref and any(part in lower for part in IN_USE):
            return in_use(ref, self.name)
        if ref and any(part in lower for part in NOT_FOUND):
            return not_found(ref, self.name)
        tail = text[-STDERR_TAIL:].strip() or "see the output above"
        return LaunchwrightError(
            "gpu-image.docker.failed",
            f"docker {failure.command} failed with exit code {failure.result.code}: {tail}",
            context={"command": failure.command, "code": failure.result.code, "refs": failure.refs},
        )

    def _check(self, command: str, result: RunResult, *refs: str) -> RunResult:
        if result.code != 0:
            raise self._raise(_Failure(command, result, refs))
        return result

    def build(self, request: BuildRequest) -> None:
        args = ["build", "--file", str(request.dockerfile)]
        for ref in tags_of(request):
            args += ["--tag", ref]
        if request.target:
            args += ["--target", request.target]
        for key, value in sorted(request.build_args.items()):
            args += ["--build-arg", f"{key}={value}"]
        for key, value in sorted(request.labels.items()):
            args += ["--label", f"{key}={value}"]
        cache_from, cache_to = cache_refs(request)
        for ref in cache_from:
            args += ["--cache-from", ref]
        for ref in cache_to:
            args += ["--cache-to", ref]
        if cache_from or cache_to:
            # A builder that exports a cache keeps the image out of the local store unless
            # told to load it, and the guard reads the image from that store.
            args.append("--load")
        args.append(str(request.context))
        self._check("build", self._transfer(*args))

    def push(self, ref: str) -> None:
        split_ref(ref)
        pushed = self._transfer("image", "push", ref)
        self._check("push", pushed, ref)

    def pull(self, ref: str) -> None:
        split_ref(ref)
        pulled = self._transfer("image", "pull", ref)
        self._check("pull", pulled, ref)

    def tag(self, source: str, target: str) -> None:
        split_ref(target)
        self._check("tag", self._run("image", "tag", source, target), source)

    def images(self, repository: str) -> list[ImageInfo]:
        listed = self._check(
            "image ls",
            self._run("image", "ls", "--format", "{{.Repository}}:{{.Tag}}", repository),
        )
        refs = sorted(
            {
                line.strip()
                for line in listed.stdout.decode("utf-8").splitlines()
                if line.strip() and "<none>" not in line
            }
        )
        if not refs:
            return []
        result = self._check("image inspect", self._run("image", "inspect", *refs), *refs)
        wanted = set(refs)
        rows: list[ImageInfo] = []
        # Two tags of one image give two equal objects, each with both tags.
        for item in _json_list(result.stdout, "image inspect"):
            for ref in item.get("RepoTags") or []:
                if ref in wanted:
                    wanted.discard(ref)
                    rows.append(image_info(ref, item))
        return rows

    def remove(self, ref: str) -> bool:
        result = self._run("image", "rm", ref)
        if result.code == 0:
            return True
        error = self._raise(_Failure("image rm", result, (ref,)))
        if error.code == "gpu-image.docker.not_found":
            return False
        raise error

    def inspect(self, ref: str) -> ImageInfo | None:
        result = self._run("image", "inspect", ref)
        if result.code != 0:
            error = self._raise(_Failure("image inspect", result, (ref,)))
            if error.code == "gpu-image.docker.not_found":
                return None
            raise error
        items = _json_list(result.stdout, "image inspect")
        if not items:
            return None
        return image_info(ref, items[0])

    def disk_free(self) -> int:
        result = self._check("info", self._run("info", "--format", "{{.DockerRootDir}}"))
        root = result.stdout.decode("utf-8").strip()
        if not root:
            raise LaunchwrightError("gpu-image.docker.failed", "docker info names no DockerRootDir")
        try:
            return int(self._disk_usage(root).free)
        except OSError as error:
            raise LaunchwrightError(
                "gpu-image.docker.failed",
                f"cannot read the free space of {root}",
                context={"path": root},
            ) from error

    def compressed_size(self, ref: str) -> int:
        split_ref(ref)
        result = self._check("manifest inspect", self._run("manifest", "inspect", "-v", ref), ref)
        return manifest_size(_json(result.stdout, "manifest inspect"), self.config.platform, ref)

    def files(self, ref: str) -> Iterator[ImageFile]:
        rows: list[ImageFile] = []
        broken: tarfile.TarError | None = None
        with self.runner.stream(self._argv("image", "save", ref)) as stream:
            try:
                rows = list(iter_saved_image(stream.stdout))
            except tarfile.TarError as error:
                broken = error
        if stream.code not in (0, None):
            failed = RunResult(stream.code, b"", stream.stderr)
            raise self._raise(_Failure("image save", failed, (ref,))) from broken
        if broken is not None:
            raise LaunchwrightError(
                "gpu-image.docker.failed",
                f"docker image save gave no readable tar for {ref}",
                context={"ref": ref},
            ) from broken
        return iter(rows)

    def _env(self, host: str | None, extra: Mapping[str, str]) -> dict[str, str] | None:
        if self.env is None and host is None and not extra:
            return None
        env = dict(os.environ if self.env is None else self.env)
        if host:
            env["DOCKER_HOST"] = host
        env.update(extra)
        return env

    def _container(
        self,
        host: str | None,
        *args: str,
        extra: Mapping[str, str] | None = None,
        stdin: bytes | None = None,
    ) -> RunResult:
        return self.runner.run(
            self._argv(*args),
            env=self._env(host, extra or {}),
            stdin=stdin,
            timeout=self.config.container_timeout,
        )

    def run(self, spec: RunSpec, *, host: str | None = None) -> str:
        result = self._check("run", self._container(host, *run_argv(spec), extra=spec.env))
        out = result.stdout.decode("utf-8", "replace").strip()
        return out.splitlines()[-1] if out else ""

    def ps(self, label: str, *, host: str | None = None) -> list[Container]:
        result = self._check("ps", self._container(host, *ps_argv(label)))
        return parse_ps(result.stdout)

    def rm(self, container_id: str, *, host: str | None = None) -> bool:
        result = self._container(host, "rm", "--force", container_id)
        if result.code != 0 and b"no such container" in result.stderr.lower():
            return False
        self._check("rm", result)
        return True

    def logs(self, container_id: str, tail: int, *, host: str | None = None) -> str:
        args = ("logs", "--tail", str(int(tail)), container_id)
        result = self._check("logs", self._container(host, *args))
        return (result.stdout + result.stderr).decode("utf-8", "replace")

    def version(self, *, host: str | None = None) -> str:
        args = ("version", "--format", "{{.Server.Version}}")
        result = self._check("version", self._container(host, *args))
        return result.stdout.decode("utf-8", "replace").strip()

    def login(
        self, server: str, username: str, password: str, *, host: str | None = None
    ) -> None:
        args = ("login", server, "--username", username, "--password-stdin")
        self._check("login", self._container(host, *args, stdin=password.encode()))


def run_argv(spec: RunSpec) -> list[str]:
    """The arguments of ``docker run``. Each env name goes in argv without its value."""
    args = ["run", "--detach", "--name", spec.name, "--gpus", spec.gpus]
    for key, value in sorted(spec.labels.items()):
        args += ["--label", f"{key}={value}"]
    for volume in spec.volumes:
        args += ["--volume", volume]
    if spec.network == "host":
        args += ["--network", "host"]
    for name in sorted(spec.env):
        args += ["--env", name]
    return [*args, "--entrypoint", "/bin/bash", spec.image, "-c", spec.command]


def ps_argv(label: str) -> list[str]:
    """The arguments of ``docker ps`` for every container with the label key ``label``."""
    return ["ps", "--all", "--no-trunc", "--filter", f"label={label}", "--format", "{{json .}}"]


def parse_ps(stdout: bytes) -> list[Container]:
    """The containers of ``docker ps --format '{{json .}}'``: one JSON object per line."""
    found: list[Container] = []
    for line in stdout.splitlines():
        if not line.strip():
            continue
        row = _json(line, "ps")
        if not isinstance(row, dict):
            raise LaunchwrightError(
                "gpu-image.docker.failed",
                "docker ps gave no JSON object",
                context={"command": "ps"},
            )
        labels = dict(
            part.split("=", 1) for part in str(row.get("Labels") or "").split(",") if "=" in part
        )
        found.append(
            Container(str(row.get("ID")), str(row.get("Names")), str(row.get("State")), labels)
        )
    return found


def _json(data: bytes, command: str) -> Any:
    try:
        return json.loads(data.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise LaunchwrightError(
            "gpu-image.docker.failed",
            f"docker {command} gave no JSON",
            context={"command": command},
        ) from error


def _json_list(data: bytes, command: str) -> list[dict[str, Any]]:
    parsed = _json(data, command)
    if not isinstance(parsed, list) or not all(isinstance(item, dict) for item in parsed):
        raise LaunchwrightError(
            "gpu-image.docker.failed",
            f"docker {command} gave no JSON array of objects",
            context={"command": command},
        )
    return parsed


_FRACTION = re.compile(r"(\.\d{6})\d+")


def parse_created(text: str) -> datetime:
    """The ``Created`` time of ``docker image inspect``: RFC 3339 with up to 9 fraction digits."""
    clean = _FRACTION.sub(r"\1", text.strip()).replace("Z", "+00:00")
    try:
        value = datetime.fromisoformat(clean)
    except ValueError as error:
        raise LaunchwrightError(
            "gpu-image.docker.failed", f"bad image time '{text}'", context={"created": text}
        ) from error
    return value if value.tzinfo else value.replace(tzinfo=UTC)


def image_info(ref: str, item: Mapping[str, Any]) -> ImageInfo:
    """One ``ImageInfo`` from one object of ``docker image inspect``."""
    repository, tag = split_ref(ref)
    config = item.get("Config") or {}
    labels = config.get("Labels") or {}
    return ImageInfo(
        ref=ref,
        repository=repository,
        tag=tag,
        id=str(item["Id"]),
        size=int(item.get("Size") or 0),
        created=parse_created(str(item["Created"])),
        labels={str(k): str(v) for k, v in labels.items()},
    )


def manifest_size(parsed: Any, platform: str, ref: str) -> int:
    """The sum of the layer and config sizes in the output of ``docker manifest inspect -v``.

    A manifest list gives an array with one object per platform. One image gives one object.
    """
    entries = parsed if isinstance(parsed, list) else [parsed]
    wanted = platform.split("/")
    chosen: dict[str, Any] | None = None
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        found = (entry.get("Descriptor") or {}).get("platform")
        if len(entries) == 1 or (
            isinstance(found, dict)
            and [
                found.get("os"),
                found.get("architecture"),
                *([found.get("variant")] if len(wanted) == 3 else []),
            ]
            == wanted
        ):
            chosen = entry
            break
    if chosen is None:
        raise LaunchwrightError(
            "gpu-image.docker.platform",
            f"image '{ref}' has no {platform} manifest",
            context={"ref": ref, "platform": platform},
        )
    manifest = chosen.get("SchemaV2Manifest") or chosen.get("OCIManifest")
    if not isinstance(manifest, dict) or not isinstance(manifest.get("layers"), list):
        raise LaunchwrightError(
            "gpu-image.docker.failed",
            f"docker manifest inspect gave no layers for '{ref}'",
            context={"ref": ref},
        )
    config = manifest.get("config") or {}
    return int(config.get("size") or 0) + sum(int(layer["size"]) for layer in manifest["layers"])


def iter_saved_image(stream: IO[bytes]) -> Iterator[ImageFile]:
    """Each regular file of each layer in a ``docker image save`` stream, read in stream mode.

    An outer member that opens as a tar is a layer: ``<id>/layer.tar`` of the legacy layout or
    ``blobs/sha256/<digest>`` of the OCI layout. Other members (JSON) are not layers.
    """
    with tarfile.open(fileobj=stream, mode="r|*") as outer:
        for member in outer:
            if (
                not member.isfile()
                or member.name.endswith(".json")
                or member.name == "repositories"
            ):
                continue
            handle = outer.extractfile(member)
            if handle is None:
                continue
            layer = _layer_name(member.name)
            try:
                # Closed by the ``with inner`` below; the open alone tells a layer from a blob.
                inner = tarfile.open(fileobj=handle, mode="r|*")  # noqa: SIM115
            except tarfile.ReadError:
                # The member does not open as a tar, so it is a config or index blob.
                continue
            with inner:
                for entry in inner:
                    if entry.isfile() or entry.islnk():
                        yield ImageFile(layer, _clean(entry.name), entry.size)


def _layer_name(name: str) -> str:
    if name.startswith("blobs/sha256/"):
        return "sha256:" + name.rsplit("/", 1)[-1][:12]
    return name.split("/", 1)[0][:12]


def _clean(path: str) -> str:
    while path.startswith(("./", "/")):
        path = path[1:] if path.startswith("/") else path[2:]
    return path
