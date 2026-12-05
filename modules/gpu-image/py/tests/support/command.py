"""Helpers of the lw-gpu command tests: a config file, a run of main, and shell scripts."""

import io
from pathlib import Path

from launchwright.gpu_image import (
    BuildRequest,
    FakeDockerClient,
    ImageFile,
    main,
)

REPO = "registry.invalid/acme/app"


def files(request: BuildRequest) -> list[ImageFile]:
    return [ImageFile("l0", "etc/os-release", 10)]


def config(project: Path, store: Path, extra: str = "") -> Path:
    path = project / "lw.toml"
    path.write_text(
        f'[storage]\ndefault = "local"\n[storage.drivers.local]\nroot = "{store}"\n\n'
        f'[gpu-image]\nrepository = "{REPO}"\n{extra}',
        encoding="utf-8",
    )
    return path


def run(*argv: str, docker: FakeDockerClient | None = None) -> tuple[int, str]:
    out = io.StringIO()
    code = main(list(argv), out=out, docker=docker or FakeDockerClient(build_files=files))
    return code, out.getvalue()


def script(folder: Path, name: str, body: str) -> str:
    """A shell script in ``folder``, and the command that runs it through ``sh``."""
    path = folder / name
    path.write_text(f"{body}\n", encoding="utf-8")
    return f"sh {path}"
