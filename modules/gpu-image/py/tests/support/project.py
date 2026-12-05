"""A GPU project tree for the gpu-image tests."""

from pathlib import Path

SPEECH_LOCK = "faster-whisper==1.2.1\nav==18.0.0 ; python_version >= '3.12'\n"
VISION_LOCK = "--extra-index-url https://wheels.invalid/cu128\nvllm==0.24.0\n"
IMAGES = """
[target.gpu]
base = "cu128"
families = ["speech", "vision"]
pythonpath = ["src"]
entrypoint = ["python", "-m", "app.host"]
apt = ["ffmpeg"]

[target.gpu-trusted]
base = "cu128"
families = ["speech"]
trusted = true
repository = "registry.invalid/acme/trusted"
"""


CUDA_DEVEL = "nvidia/cuda:12.8.1-devel-ubuntu24.04@sha256:" + "ab" * 32
COMFYUI_SCRIPT = "lw_pin https://git.invalid/comfyui.git " + "c" * 40 + ' "$1/app"\n'
FLASH_SCRIPT = 'pip wheel --no-deps -w "$1" flash-attn==2.8.3\n'
NODES = "node-pack==1.0.0\n"
TORCH_PINS = "torch==2.11.0\n"
MEDIA = """
[target.media]
base = "cu128"
families = ["speech", "comfyui"]
env = { COMFY_PORT = "8188", HF_HUB_OFFLINE = "1" }
"""


TRUSTED_REPO = "registry.invalid/acme/pool"
UNTRUSTED_REPO = "registry.invalid/acme/pool-rented"
POOL = f"""
[target.pool]
base = "cu128"
families = ["speech", "vision"]
pythonpath = ["src"]
weightsLock = true
check = "import app.host"

[target.pool.variants]
trusted = "{TRUSTED_REPO}"
untrusted = "{UNTRUSTED_REPO}"
"""
WEIGHTS_LOCK = """# The weight sets of the pool.
version = 1

[[set]]
name = "whisper"
source = "hf:acme/whisper@0123456789abcdef0123456789abcdef01234567"
meta = { role = "transcribe", services = ["gpu.stt"] }
files = [{ path = "model.bin", size = 4, sha256 = "%s" }]
""" % ("ab" * 32)


def write_pool(root: Path) -> Path:
    """Add the target ``pool`` with two variants, ``weightsLock`` and a ``check``, and the
    weights lock of the project."""
    images = root / "gpu" / "images.toml"
    images.write_text(images.read_text(encoding="utf-8") + POOL, encoding="utf-8")
    (root / "weights.lock").write_text(WEIGHTS_LOCK, encoding="utf-8")
    return root


def write_script_family(root: Path) -> Path:
    """Add the script family ``comfyui``, the builder ``flash-attn`` and the target ``media``."""
    families = root / "gpu" / "families"
    (families / "comfyui.toml").write_text(
        'script = "comfyui.sh"\nfiles = ["config/gpu/nodes.txt"]\nuses = ["flash-attn"]\n'
        'check = "import torch, flash_attn_2_cuda"\napt = ["git"]\n',
        encoding="utf-8",
    )
    (families / "comfyui.sh").write_text(COMFYUI_SCRIPT, encoding="utf-8")
    builders = root / "gpu" / "builders"
    builders.mkdir()
    (builders / "flash-attn.toml").write_text(
        f'from = "{CUDA_DEVEL}"\nscript = "flash-attn.sh"\nfiles = ["config/gpu/torch.txt"]\n'
        'apt = ["python3.12-venv", "python3.12-dev"]\n',
        encoding="utf-8",
    )
    (builders / "flash-attn.sh").write_text(FLASH_SCRIPT, encoding="utf-8")
    infra = root / "config" / "gpu"
    infra.mkdir(parents=True)
    (infra / "nodes.txt").write_text(NODES, encoding="utf-8")
    (infra / "torch.txt").write_text(TORCH_PINS, encoding="utf-8")
    images = root / "gpu" / "images.toml"
    images.write_text(images.read_text(encoding="utf-8") + MEDIA, encoding="utf-8")
    return root


def write_project(root: Path) -> Path:
    families = root / "gpu" / "families"
    families.mkdir(parents=True)
    (families / "speech.toml").write_text(
        'lock = "speech.txt"\ncheck = "import faster_whisper"\n', encoding="utf-8"
    )
    (families / "speech.txt").write_text(SPEECH_LOCK, encoding="utf-8")
    (families / "vision.toml").write_text(
        'base = "cu128"\nlock = "vision.txt"\ncheck = "import vllm"\napt = ["libgl1"]\n',
        encoding="utf-8",
    )
    (families / "vision.txt").write_text(VISION_LOCK, encoding="utf-8")
    (root / "gpu" / "images.toml").write_text(IMAGES, encoding="utf-8")
    package = root / "src" / "app"
    package.mkdir(parents=True)
    (package / "__init__.py").write_text("", encoding="utf-8")
    (package / "host.py").write_text("def main() -> int:\n    return 0\n", encoding="utf-8")
    (package / "data.json").write_text('{"a": 1}\n', encoding="utf-8")
    return root
