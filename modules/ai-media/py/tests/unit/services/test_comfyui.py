import errno
import hashlib
import json
from pathlib import Path
from typing import Any

import pytest
import respx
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


OTHER_GRAPH = {"9": {"class_type": "CLIPTextEncode", "inputs": {"text": ""}}}


def run_and_read_the_posted_graph(comfy: ComfyClient, **call: Any) -> dict[str, Any]:
    with respx.mock(assert_all_mocked=True) as router:
        prompt = router.post("http://comfy.test:8188/prompt").respond(
            200, json={"prompt_id": "p1", "node_errors": {}}
        )
        router.get("http://comfy.test:8188/history/p1").respond(
            200, json={"p1": {"status": {"status_str": "success", "completed": True}}}
        )
        assert comfy.run({"prompt": "a cat"}, **call) == []
        posted: dict[str, Any] = json.loads(prompt.calls.last.request.content)["prompt"]
        return posted


def test_run_posts_the_config_graph_when_the_call_names_none() -> None:
    assert run_and_read_the_posted_graph(client(None)) == {
        "6": {"class_type": "CLIPTextEncode", "inputs": {"text": "a cat"}}
    }


def test_run_posts_the_graph_and_the_bindings_of_the_call() -> None:
    comfy = client(None)
    posted = run_and_read_the_posted_graph(comfy, graph=OTHER_GRAPH, bindings={"prompt": "9.text"})
    assert posted == {"9": {"class_type": "CLIPTextEncode", "inputs": {"text": "a cat"}}}
    assert OTHER_GRAPH["9"]["inputs"]["text"] == ""
    assert run_and_read_the_posted_graph(comfy).keys() == {"6"}


def test_run_reads_the_graph_of_the_call_from_a_json_file(tmp_path: Path) -> None:
    path = tmp_path / "variant.json"
    path.write_text(json.dumps(OTHER_GRAPH))
    posted = run_and_read_the_posted_graph(client(None), graph=path, bindings={"prompt": "9.text"})
    assert posted["9"]["inputs"]["text"] == "a cat"


def test_run_refuses_a_graph_of_the_call_that_the_bindings_do_not_fit(tmp_path: Path) -> None:
    comfy = client(None)
    with respx.mock(assert_all_mocked=True) as router:
        error = raises(
            "ai-media.params.invalid", lambda: comfy.run({"prompt": "x"}, graph=OTHER_GRAPH)
        )
        assert "binding 'prompt' = '6.text' names no node input" in str(error)
        missing = tmp_path / "none.json"
        raises("ai-media.params.invalid", lambda: comfy.run({"prompt": "x"}, graph=missing))
        raises("ai-media.params.invalid", lambda: comfy.run({}, graph={"1": {"inputs": {}}}))
        assert router.calls.call_count == 0
