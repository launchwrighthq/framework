import gzip
import io
import json
import tarfile
from collections.abc import Iterator, Mapping, Sequence
from contextlib import contextmanager
from dataclasses import replace
from datetime import UTC, datetime
from pathlib import Path

import pytest
from launchwright.gpu_image import (
    BuildRequest,
    CliDockerClient,
    ImageFile,
    ProcessRunner,
    RunResult,
    RunSpec,
    Stream,
    iter_saved_image,
    manifest_size,
)
from launchwright.gpu_image.drivers.docker.cli import image_info, parse_created, ps_argv, run_argv
from launchwright.gpu_image.testing import saved_image
from launchwright.kernel import LaunchwrightError

FIXTURES = Path(__file__).resolve().parents[5] / "fixtures" / "docker"
REF = "registry.invalid/acme/app-gpu:img-0123456789ab-ba9876543210"


class Recorded:
    """A runner that answers each argv with a recorded result."""

    def __init__(self, answers: dict[tuple[str, ...], RunResult] | None = None) -> None:
        self.answers = answers or {}
        self.calls: list[list[str]] = []
        self.echo: list[bool] = []
        self.envs: list[dict[str, str] | None] = []
        self.stdins: list[bytes | None] = []
        self.timeouts: list[float | None] = []
        self.saved = b""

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
        self.echo.append(echo)
        self.envs.append(None if env is None else dict(env))
        self.stdins.append(stdin)
        self.timeouts.append(timeout)
        return self.answers.get(tuple(argv[1:]), RunResult(0, b"", b""))

    @contextmanager
    def stream(self, argv: Sequence[str]) -> Iterator[Stream]:
        self.calls.append(list(argv))
        stream = Stream(io.BytesIO(self.saved))
        yield stream
        stream.code = 0


def fixture(name: str) -> bytes:
    return (FIXTURES / name).read_bytes()


SPEC = RunSpec(
    image=REF,
    name="lw-test-1",
    command="lw-gpu-host",
    gpus="all",
    labels={"lw.label": "lw-test-1"},
    env={"LW_BROKER_TOKEN": "lwb.h1.secret", "LW_HOST_ID": "h1"},
)


def test_build_passes_file_tags_target_args_and_labels(tmp_path: Path) -> None:
    runner = Recorded()
    client = CliDockerClient({"binary": "/usr/bin/docker", "echo": True}, runner=runner)
    client.build(
        BuildRequest(
            tmp_path,
            tmp_path / "gpu.Dockerfile",
            ("r.invalid/a:base-0123456789ab", "r.invalid/a:x"),
            target="deps",
            build_args={"B": "2", "A": "1"},
            labels={"k": "v"},
        )
    )
    assert runner.calls == [
        [
            "/usr/bin/docker",
            "build",
            "--file",
            str(tmp_path / "gpu.Dockerfile"),
            "--tag",
            "r.invalid/a:base-0123456789ab",
            "--tag",
            "r.invalid/a:x",
            "--target",
            "deps",
            "--build-arg",
            "A=1",
            "--build-arg",
            "B=2",
            "--label",
            "k=v",
            str(tmp_path),
        ]
    ]
    assert runner.echo == [True]


def test_build_passes_the_cache_references_and_loads_the_image(tmp_path: Path) -> None:
    runner = Recorded()
    client = CliDockerClient({"binary": "/usr/bin/docker"}, runner=runner)
    source = "type=registry,ref=r.invalid/a:buildcache"
    request = BuildRequest(
        tmp_path,
        tmp_path / "gpu.Dockerfile",
        ("r.invalid/a:x",),
        cache_from=(source, "type=local,src=/cache"),
        cache_to=(f"{source},mode=max",),
    )
    client.build(request)
    assert runner.calls[0][6:] == [
        "--cache-from",
        source,
        "--cache-from",
        "type=local,src=/cache",
        "--cache-to",
        f"{source},mode=max",
        "--load",
        str(tmp_path),
    ]
    # A build with no cache reference keeps the argv of the default builder.
    client.build(replace(request, cache_from=(), cache_to=()))
    assert "--load" not in runner.calls[1]
    with pytest.raises(LaunchwrightError) as info:
        client.build(replace(request, cache_from=("type=local,src=/a\n--push",)))
    assert info.value.code == "gpu-image.build.invalid"
    assert len(runner.calls) == 2


def test_push_pull_tag_and_remove_argv() -> None:
    runner = Recorded()
    client = CliDockerClient(runner=runner)
    client.push(REF)
    client.pull(REF)
    client.tag(REF, "registry.invalid/acme/app-gpu:current")
    assert client.remove(REF) is True
    assert [call[1:] for call in runner.calls] == [
        ["image", "push", REF],
        ["image", "pull", REF],
        ["image", "tag", REF, "registry.invalid/acme/app-gpu:current"],
        ["image", "rm", REF],
    ]


def test_inspect_parses_the_recorded_output() -> None:
    runner = Recorded({("image", "inspect", REF): RunResult(0, fixture("image-inspect.json"), b"")})
    info = CliDockerClient(runner=runner).inspect(REF)
    assert info is not None
    assert (info.repository, info.tag) == (
        "registry.invalid/acme/app-gpu",
        "img-0123456789ab-ba9876543210",
    )
    assert info.size == 13021847552
    assert info.created == datetime(2026, 11, 10, 8, 15, 42, 918273, tzinfo=UTC)
    assert info.labels["dev.launchwright.code"] == "ba9876543210"


def test_images_inspects_each_tag_of_the_repository_once() -> None:
    repository = "registry.invalid/acme/app-gpu"
    listing = f"{REF}\n{repository}:current\n<none>:<none>\n".encode()
    runner = Recorded(
        {
            ("image", "ls", "--format", "{{.Repository}}:{{.Tag}}", repository): RunResult(
                0, listing, b""
            ),
            ("image", "inspect", f"{repository}:current", REF): RunResult(
                0, fixture("image-inspect.json"), b""
            ),
        }
    )
    rows = CliDockerClient(runner=runner).images(repository)
    assert sorted(row.tag for row in rows) == ["current", "img-0123456789ab-ba9876543210"]


def test_missing_image_and_in_use_and_failure() -> None:
    no_such = RunResult(1, b"[]\n", b"Error: No such image: x\n")
    used = RunResult(
        1,
        b"",
        b'Error response from daemon: conflict: unable to remove repository reference "r" '
        b"(must force) - container 1a2b is using its referenced image 3c4d\n",
    )
    denied = RunResult(1, b"", b"denied: permission_denied: write_package\n")
    runner = Recorded(
        {
            ("image", "inspect", REF): no_such,
            ("image", "rm", REF): no_such,
            ("image", "rm", "r.invalid/a:used"): used,
            ("image", "push", "r.invalid/a:denied"): denied,
        }
    )
    client = CliDockerClient(runner=runner)
    assert client.inspect(REF) is None
    assert client.remove(REF) is False
    with pytest.raises(LaunchwrightError) as info:
        client.remove("r.invalid/a:used")
    assert info.value.code == "gpu-image.docker.in_use"
    with pytest.raises(LaunchwrightError) as info:
        client.push("r.invalid/a:denied")
    assert info.value.code == "gpu-image.docker.failed"
    assert "permission_denied" in info.value.message
    assert info.value.context["code"] == 1


def test_disk_free_reads_the_docker_root() -> None:
    seen: list[str] = []

    class Usage:
        free = 42

    def usage(path: str) -> Usage:
        seen.append(path)
        return Usage()

    runner = Recorded(
        {("info", "--format", "{{.DockerRootDir}}"): RunResult(0, b"/srv/docker\n", b"")}
    )
    assert CliDockerClient(runner=runner, disk_usage=usage).disk_free() == 42
    assert seen == ["/srv/docker"]


def test_compressed_size_picks_the_platform() -> None:
    parsed = json.loads(fixture("manifest-list.json"))
    assert manifest_size(parsed, "linux/amd64", REF) == 9412 + 29124586 + 5890000000
    assert manifest_size(parsed, "linux/arm64/v8", REF) == 9000 + 100
    with pytest.raises(LaunchwrightError) as info:
        manifest_size(parsed, "linux/s390x", REF)
    assert info.value.code == "gpu-image.docker.platform"
    runner = Recorded(
        {("manifest", "inspect", "-v", REF): RunResult(0, fixture("manifest-list.json"), b"")}
    )
    assert CliDockerClient(runner=runner).compressed_size(REF) == 9412 + 29124586 + 5890000000


def test_parse_created_handles_nanoseconds_and_offsets() -> None:
    assert parse_created("2026-11-10T08:15:42Z") == datetime(2026, 11, 10, 8, 15, 42, tzinfo=UTC)
    assert parse_created("2026-11-10T08:15:42.1Z").microsecond == 100000
    with pytest.raises(LaunchwrightError):
        parse_created("yesterday")
    item = json.loads(fixture("image-inspect.json"))[0]
    assert image_info(REF, item).id.startswith("sha256:4b1d")


def _legacy_save(files: dict[str, int]) -> bytes:
    layer = io.BytesIO()
    with tarfile.open(fileobj=layer, mode="w") as inner:
        for path, size in files.items():
            info = tarfile.TarInfo(path)
            info.size = size
            inner.addfile(info, io.BytesIO(b"\0" * size))
        folder = tarfile.TarInfo("opt/dir")
        folder.type = tarfile.DIRTYPE
        inner.addfile(folder)
    zipped = gzip.compress(layer.getvalue())
    out = io.BytesIO()
    with tarfile.open(fileobj=out, mode="w") as outer:
        for name, data in (
            ("manifest.json", b"[]"),
            ("abcdef0123456789abcdef/layer.tar", layer.getvalue()),
            ("fedcba9876543210/layer.tar.gz", zipped),
            ("repositories", b"{}"),
        ):
            info = tarfile.TarInfo(name)
            info.size = len(data)
            outer.addfile(info, io.BytesIO(data))
    return out.getvalue()


def test_files_reads_legacy_gzip_and_oci_layouts() -> None:
    rows = list(iter_saved_image(io.BytesIO(_legacy_save({"./opt/lw/a.py": 3, "/.env": 1}))))
    assert [(row.layer, row.path, row.size) for row in rows] == [
        ("abcdef012345", "opt/lw/a.py", 3),
        ("abcdef012345", ".env", 1),
        ("fedcba987654", "opt/lw/a.py", 3),
        ("fedcba987654", ".env", 1),
    ]
    oci = saved_image([ImageFile("l1", "w/model.safetensors", 5), ImageFile("l2", "etc/x", 2)])
    runner = Recorded()
    runner.saved = oci
    found = list(CliDockerClient(runner=runner).files(REF))
    assert sorted((row.path, row.size) for row in found) == [
        ("etc/x", 2),
        ("w/model.safetensors", 5),
    ]
    assert all(row.layer.startswith("sha256:") for row in found)


def test_the_config_sets_the_time_limit_of_each_kind_of_call() -> None:
    runner = Recorded()
    config = {"callTimeout": 7, "transferTimeout": 9, "containerTimeout": 3}
    client = CliDockerClient(config, runner=runner, env={"PATH": "/usr/bin"})
    client.tag(REF, REF)
    client.push(REF)
    client.run(SPEC)
    assert runner.timeouts == [7, 9, 3]
    process = CliDockerClient({"transferTimeout": 9}).runner
    assert isinstance(process, ProcessRunner)
    assert process.stream_timeout == 9


def test_bad_config_is_refused() -> None:
    with pytest.raises(ValueError, match="platform"):
        CliDockerClient({"platform": "Linux"})


def test_run_puts_env_values_in_the_process_env_not_in_argv() -> None:
    runner = Recorded()
    client = CliDockerClient(runner=runner, env={"PATH": "/usr/bin"})
    client.run(SPEC, host="ssh://deploy@192.0.2.10")
    args, env = runner.calls[0], runner.envs[0]
    assert "lwb.h1.secret" not in " ".join(args)
    assert args.count("--env") == 2
    assert "LW_BROKER_TOKEN" in args
    assert env == {
        "PATH": "/usr/bin",
        "DOCKER_HOST": "ssh://deploy@192.0.2.10",
        "LW_BROKER_TOKEN": "lwb.h1.secret",
        "LW_HOST_ID": "h1",
    }


def test_run_adds_the_host_network_only_when_asked() -> None:
    runner = Recorded()
    client = CliDockerClient(runner=runner, env={"PATH": "/usr/bin"})
    client.run(SPEC)
    client.run(replace(SPEC, network="host"))
    bridge, host = runner.calls
    assert "--network" not in bridge
    assert host[host.index("--network") + 1] == "host"
    assert host.index("--network") < host.index("--entrypoint")


def test_run_returns_the_last_line_of_docker_run() -> None:
    container = "a" * 64
    pulled = f"Unable to find image locally\n{container}\n".encode()
    runner = Recorded({tuple(run_argv(SPEC)): RunResult(0, pulled, b"")})
    assert CliDockerClient(runner=runner).run(SPEC) == container


def test_login_sends_the_password_on_stdin_only() -> None:
    runner = Recorded()
    CliDockerClient(runner=runner).login("ghcr.io", "bot", "ghp-test-not-a-token")
    assert "ghp-test-not-a-token" not in " ".join(runner.calls[0])
    assert runner.stdins == [b"ghp-test-not-a-token"]


def test_rm_of_a_missing_container_returns_false() -> None:
    missing = RunResult(1, b"", b"Error response from daemon: No such container: abc\n")
    runner = Recorded({("rm", "--force", "abc"): missing})
    assert CliDockerClient(runner=runner).rm("abc") is False


def test_ps_parses_one_json_object_per_line() -> None:
    row = (
        b'{"ID":"0123456789ab","Names":"lw-test-1","State":"exited",'
        b'"Labels":"lw.host=box1,lw.label=lw-test-1"}\n'
    )
    runner = Recorded({tuple(ps_argv("lw.label")): RunResult(0, row, b"")})
    [found] = CliDockerClient(runner=runner).ps("lw.label")
    assert (found.id, found.name, found.state) == ("0123456789ab", "lw-test-1", "exited")
    assert found.labels == {"lw.host": "box1", "lw.label": "lw-test-1"}


def test_ps_refuses_a_line_that_is_no_json() -> None:
    runner = Recorded({tuple(ps_argv("lw.label")): RunResult(0, b"not json\n", b"")})
    with pytest.raises(LaunchwrightError) as info:
        CliDockerClient(runner=runner).ps("lw.label")
    assert info.value.code == "gpu-image.docker.failed"
