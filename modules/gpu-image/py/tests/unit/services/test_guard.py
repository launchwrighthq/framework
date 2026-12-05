import pytest
from launchwright.gpu_image import (
    CliDockerClient,
    FakeDockerClient,
    GuardPolicy,
    ImageFile,
    Reason,
    classify,
    guard_image,
    scan,
)
from launchwright.gpu_image.services.guard import refused
from launchwright.gpu_image.testing import DockerEmulator

MB = 1024 * 1024
UNTRUSTED = GuardPolicy(trusted=False, app_packages=("app",))
TRUSTED = GuardPolicy(trusted=True, app_packages=("app",))


@pytest.mark.parametrize(
    ("path", "size", "reason"),
    [
        ("/app/.env", 10, Reason.ENV_FILE),
        ("./opt/lw/releases/x/.env.production", 10, Reason.ENV_FILE),
        ("weights/whisper/config.json", 10, Reason.WEIGHTS_DIR),
        ("opt/models/flux.safetensors", 10, Reason.WEIGHTS_FILE),
        ("root/.cache/huggingface/x.gguf", 10, Reason.WEIGHTS_FILE),
        ("opt/x/model.CKPT", 10, Reason.WEIGHTS_FILE),
        ("opt/x/pytorch_model.bin", 20 * MB, Reason.WEIGHTS_FILE),
        ("opt/x/model.pth", 20 * MB, Reason.WEIGHTS_FILE),
        ("opt/x/models/detector.onnx", 10, Reason.WEIGHTS_FILE),
        ("opt/svc/v/lib/python3.12/site-packages/x/big.safetensors", 20 * MB, Reason.WEIGHTS_FILE),
        ("opt/lw/releases/abc/src/app/host.py", 10, Reason.PYTHON_SOURCE),
        ("usr/local/lib/python3.12/site-packages/app/core.py", 10, Reason.PYTHON_SOURCE),
    ],
)
def test_untrusted_refusals(path: str, size: int, reason: Reason) -> None:
    assert classify(path, size, UNTRUSTED) is reason


@pytest.mark.parametrize(
    ("path", "size"),
    [
        ("opt/svc/v/lib/python3.12/site-packages/x/hadamard.safetensors", 2 * MB),
        ("opt/svc/v/lib/python3.12/site-packages/distutils-precedence.pth", 200),
        ("opt/x/small.bin", 5 * MB),
        ("opt/x/graph.onnx", 10),
        ("opt/svc/v/lib/python3.12/site-packages/triton/compiler.py", 10),
        ("usr/local/lib/python3.12/site-packages/torch/__init__.py", 10),
        ("opt/lw/releases/abc/src/app/host.pyc", 10),
        ("opt/lw/releases/abc/src/app/.wh..env", 0),
        ("etc/environment", 10),
    ],
)
def test_allowed_files(path: str, size: int) -> None:
    assert classify(path, size, UNTRUSTED) is None


def test_a_trusted_image_may_hold_sources_but_no_weights_or_env() -> None:
    assert classify("opt/lw/releases/abc/src/app/host.py", 10, TRUSTED) is None
    assert classify("opt/lw/.env", 10, TRUSTED) is Reason.ENV_FILE
    assert classify("opt/x/model.safetensors", 10, TRUSTED) is Reason.WEIGHTS_FILE


def test_allow_globs_and_threshold() -> None:
    policy = GuardPolicy(threshold=100, allow=("/usr/share/fonts/*",))
    assert classify("opt/x/a.bin", 101, policy) is Reason.WEIGHTS_FILE
    assert classify("opt/x/a.bin", 100, policy) is None
    report = scan(
        "r.invalid/a:x",
        [ImageFile("l1", "usr/share/fonts/big.bin", 1000), ImageFile("l1", "opt/big.bin", 1000)],
        policy,
    )
    assert [finding.path for finding in report.findings] == ["opt/big.bin"]


def test_report_lists_every_finding_even_a_deleted_one() -> None:
    docker = FakeDockerClient()
    docker.seed(
        "r.invalid/a:img",
        [
            ImageFile("l1", "opt/lw/releases/c/src/app/host.py", 120),
            ImageFile("l2", "opt/lw/releases/c/src/app/.wh.host.py", 0),
            ImageFile("l2", "app/.env", 30),
            ImageFile("l3", "srv/m/flux.safetensors", 4 * MB),
            ImageFile("l3", "etc/os-release", 300),
        ],
    )
    report = guard_image(docker, "r.invalid/a:img", UNTRUSTED)
    assert not report.ok
    assert report.files == 5
    assert report.lines() == [
        "refused python_source: /opt/lw/releases/c/src/app/host.py (120 bytes, layer l1)",
        "refused env_file: /app/.env (30 bytes, layer l2)",
        "refused weights_file: /srv/m/flux.safetensors (4194304 bytes, layer l3)",
        "guard r.invalid/a:img (untrusted): 3 forbidden files of 5 read: "
        "1 env_file, 1 python_source, 1 weights_file",
    ]
    error = refused(report)
    assert error.code == "gpu-image.guard.refused"
    assert error.context["findings"][1] == {
        "path": "/app/.env",
        "reason": "env_file",
        "size": 30,
        "layer": "l2",
    }


def test_a_clean_image_passes_through_the_cli_driver() -> None:
    emulator = DockerEmulator()
    emulator.seed(
        "r.invalid/a:img",
        [ImageFile("l1", "opt/lw/releases/c/src/app/host.pyc", 12), ImageFile("l1", "etc/x", 3)],
    )
    report = guard_image(CliDockerClient(runner=emulator), "r.invalid/a:img", UNTRUSTED)
    assert report.ok
    assert report.lines() == ["guard r.invalid/a:img (untrusted): clean, 2 files read"]
    assert emulator.calls[-1][1:] == ["image", "save", "r.invalid/a:img"]
