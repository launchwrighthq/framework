import errno
import hashlib
from pathlib import Path

import pytest
from launchwright.ai_media.services.comfyui import ComfyClient, ComfyConfig
from launchwright.ai_media.testing import raises

GRAPH = {"6": {"class_type": "CLIPTextEncode", "inputs": {"text": ""}}}
LORA = b"lora weights"
LORA_NAME = f"lw/{hashlib.sha256(LORA).hexdigest()[:12]}-style.safetensors"


def client(models_root: Path | None, **options: object) -> ComfyClient:
    config = ComfyConfig.model_validate(
        {
            "baseUrl": "http://comfy.test:8188",
            "graph": GRAPH,
            "bindings": {"prompt": "6.text"},
            "modelsRoot": None if models_root is None else str(models_root),
        }
    )
    return ComfyClient("comfyui", config, **options)  # type: ignore[arg-type]


@pytest.fixture
def lora(tmp_path: Path) -> Path:
    path = tmp_path / "src" / "style.safetensors"
    path.parent.mkdir()
    path.write_bytes(LORA)
    return path


def test_stage_model_links_the_file_under_the_models_root_and_gives_its_graph_name(
    tmp_path: Path, lora: Path
) -> None:
    root = tmp_path / "models"
    name = client(root).stage_model(lora, "loras")
    assert name == LORA_NAME
    staged = root / "loras" / name
    assert staged.read_bytes() == LORA
    assert staged.stat().st_ino == lora.stat().st_ino


def test_stage_model_gives_the_same_name_when_the_file_is_staged_again(
    tmp_path: Path, lora: Path
) -> None:
    comfy = client(tmp_path / "models")
    assert comfy.stage_model(lora, "loras/wan") == comfy.stage_model(lora, "loras/wan")
    assert [p.name for p in (tmp_path / "models" / "loras" / "wan" / "lw").iterdir()] == [
        LORA_NAME.removeprefix("lw/")
    ]


def test_stage_model_copies_the_file_when_a_link_crosses_devices(
    tmp_path: Path, lora: Path
) -> None:
    def cross_device(_source: Path, _target: Path) -> None:
        raise OSError(errno.EXDEV, "Invalid cross-device link")

    root = tmp_path / "models"
    name = client(root, link=cross_device).stage_model(lora, "loras")
    staged = root / "loras" / name
    assert staged.read_bytes() == LORA
    assert staged.stat().st_ino != lora.stat().st_ino


def test_stage_model_without_a_models_root_raises(lora: Path) -> None:
    error = raises("ai-media.comfyui.models_root", lambda: client(None).stage_model(lora, "loras"))
    assert error.context["driver"] == "comfyui"


@pytest.mark.parametrize("folder", ["../loras", "/loras", "", "loras/../../x"])
def test_stage_model_refuses_a_folder_outside_the_models_root(
    tmp_path: Path, lora: Path, folder: str
) -> None:
    comfy = client(tmp_path / "models")
    error = raises("ai-media.comfyui.models_folder", lambda: comfy.stage_model(lora, folder))
    assert error.context["folder"] == folder
    assert not (tmp_path / "models").exists()
