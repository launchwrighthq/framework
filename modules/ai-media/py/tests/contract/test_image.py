import json
import sys
import types
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest
import respx
from launchwright.ai_media import (
    ComfyUiImageDriver,
    ComfyUiVideoDriver,
    DiffusersImageDriver,
    FakeImageDriver,
    FakeVideoDriver,
    GeminiImageDriver,
    ImageParams,
    OpenAiCompatibleImageDriver,
    VideoParams,
)
from launchwright.ai_media.drivers.image.diffusers import DiffusersConfig, load_pipeline
from launchwright.ai_media.drivers.image.fake import solid_png
from launchwright.ai_media.services.comfyui import ComfyClient, ComfyConfig, bind
from launchwright.ai_media.testing import IMAGE_CONTRACT, VIDEO_CONTRACT, raises
from launchwright.kernel.testing import contract_tests

Recorded = Callable[[str], respx.MockRouter]
FIXTURES = Path(__file__).resolve().parents[3] / "fixtures"
COMFY = "http://comfy.test:8188"
COMFY_VIDEO = "http://comfy-video.test:8188"
OTHER = "http://comfy-other.test:8188"
IMAGE_BINDINGS = {
    "prompt": "6.text",
    "seed": "31.seed",
    "steps": "31.steps",
    "guidance": "31.cfg",
    "width": "27.width",
    "height": "27.height",
}
VIDEO_BINDINGS = {
    "prompt": "6.text",
    "negative_prompt": "7.text",
    "seed": "3.seed",
    "steps": "3.steps",
    "width": "55.width",
    "height": "55.height",
    "frames": "55.length",
    "fps": "58.frame_rate",
    "image": "52.image",
}


@pytest.fixture(autouse=True)
def http_routes(recorded: Recorded) -> respx.MockRouter:
    recorded("comfyui-image.json")
    recorded("image-openai.json")
    recorded("image-gemini.json")
    return recorded("comfyui-video.json")


def image_cfg(**more: Any) -> dict[str, Any]:
    return {
        "baseUrl": COMFY,
        "graph": str(FIXTURES / "comfyui" / "flux-image.json"),
        "bindings": IMAGE_BINDINGS,
        "outputNode": "9",
        "pollSeconds": 0,
        **more,
    }


def video_cfg(**more: Any) -> dict[str, Any]:
    return {
        "baseUrl": COMFY_VIDEO,
        "graph": str(FIXTURES / "comfyui" / "wan-video.json"),
        "bindings": VIDEO_BINDINGS,
        "pollSeconds": 0,
        **more,
    }


class FakeImage:
    def __init__(self, rgb: tuple[int, int, int]) -> None:
        self.rgb = rgb

    def save(self, buffer: Any, format: str) -> None:
        assert format == "PNG"
        buffer.write(solid_png(8, 8, self.rgb))


class FakePipeline:
    """The call shape of a diffusers pipeline: keyword args in, ``.images`` out."""

    def __init__(self) -> None:
        self.calls: list[dict[str, Any]] = []

    def __call__(self, **kwargs: Any) -> Any:
        self.calls.append(kwargs)
        seed = kwargs.get("generator", 0)
        result = type("Result", (), {})()
        result.images = [FakeImage((seed % 256, len(kwargs["prompt"]) % 256, 7))]
        return result


def make_diffusers() -> DiffusersImageDriver:
    return DiffusersImageDriver(
        {"model": "black-forest-labs/FLUX.1-schnell", "device": "cpu"},
        pipeline_factory=lambda model, cfg: FakePipeline(),
        generator_factory=lambda seed, device: seed,
    )


test_image_fake = contract_tests(IMAGE_CONTRACT, FakeImageDriver)
test_image_comfyui = contract_tests(IMAGE_CONTRACT, lambda: ComfyUiImageDriver(image_cfg()))
test_image_diffusers = contract_tests(IMAGE_CONTRACT, make_diffusers)
test_image_openai = contract_tests(
    IMAGE_CONTRACT,
    lambda: OpenAiCompatibleImageDriver(
        {"baseUrl": "https://api.openai.test/v1", "apiKey": "sk-test-not-a-key"}
    ),
)
test_image_gemini = contract_tests(
    IMAGE_CONTRACT,
    lambda: GeminiImageDriver({"baseUrl": "https://gemini.test/v1beta", "apiKey": "g-test-key"}),
)
test_video_fake = contract_tests(VIDEO_CONTRACT, FakeVideoDriver)
test_video_comfyui = contract_tests(VIDEO_CONTRACT, lambda: ComfyUiVideoDriver(video_cfg()))
test_video_comfyui_text_only = contract_tests(
    VIDEO_CONTRACT,
    lambda: ComfyUiVideoDriver(
        video_cfg(bindings={k: v for k, v in VIDEO_BINDINGS.items() if k != "image"})
    ),
)


def test_comfyui_binds_the_params_into_the_graph_and_polls(http_routes: respx.MockRouter) -> None:
    driver = ComfyUiImageDriver(image_cfg())
    png = driver.generate("a red fox", ImageParams(width=768, height=512, seed=11, steps=6))
    assert png.startswith(b"\x89PNG")
    posted = json.loads(
        next(c for c in http_routes.calls if c.request.url.path == "/prompt").request.content
    )
    graph = posted["prompt"]
    assert graph["6"]["inputs"]["text"] == "a red fox"
    assert (graph["27"]["inputs"]["width"], graph["27"]["inputs"]["height"]) == (768, 512)
    assert (graph["31"]["inputs"]["seed"], graph["31"]["inputs"]["steps"]) == (11, 6)
    assert graph["31"]["inputs"]["cfg"] == 1
    assert posted["client_id"]
    history = [c for c in http_routes.calls if c.request.url.path.startswith("/history/")]
    assert len(history) == 2
    assert driver.capabilities == frozenset({"seed"})


def test_comfyui_video_uploads_the_first_image(http_routes: respx.MockRouter) -> None:
    driver = ComfyUiVideoDriver(video_cfg())
    driver.generate("a cat", VideoParams(frames=49, fps=24, image=solid_png(16, 16, (1, 2, 3))))
    paths = [c.request.url.path for c in http_routes.calls]
    assert paths[0] == "/upload/image"
    posted = json.loads(
        next(c for c in http_routes.calls if c.request.url.path == "/prompt").request.content
    )
    graph = posted["prompt"]
    assert graph["52"]["inputs"]["image"] == "lw-first-frame.png"
    assert (graph["55"]["inputs"]["length"], graph["58"]["inputs"]["frame_rate"]) == (49, 24)
    assert driver.capabilities == frozenset({"seed", "imageToVideo"})


def test_comfyui_reports_a_failed_graph_with_the_node_error(http_routes: respx.MockRouter) -> None:
    entry = {
        "p1": {
            "outputs": {},
            "status": {
                "status_str": "error",
                "completed": False,
                "messages": [
                    ["execution_start", {"prompt_id": "p1"}],
                    [
                        "execution_error",
                        {"node_type": "KSampler", "exception_message": "CUDA out of memory"},
                    ],
                ],
            },
        }
    }
    http_routes.post(f"{OTHER}/prompt").respond(200, json={"prompt_id": "p1", "node_errors": {}})
    http_routes.get(f"{OTHER}/history/p1").respond(200, json=entry)
    driver = ComfyUiImageDriver(image_cfg(baseUrl=OTHER))
    error = raises("ai-media.comfyui.failed", lambda: driver.generate("x"))
    assert "KSampler: CUDA out of memory" in str(error)


def test_comfyui_times_out_while_the_history_stays_empty(http_routes: respx.MockRouter) -> None:
    config = ComfyConfig.model_validate(image_cfg(baseUrl=OTHER, timeout=5))
    now = [0.0]

    def sleep(seconds: float) -> None:
        now[0] += 2.0

    http_routes.post(f"{OTHER}/prompt").respond(200, json={"prompt_id": "p2", "node_errors": {}})
    history = http_routes.get(f"{OTHER}/history/p2").respond(200, json={})
    client = ComfyClient("comfyui", config, sleep=sleep, clock=lambda: now[0])
    raises("ai-media.comfyui.timeout", lambda: client.run({"prompt": "x"}))
    assert history.call_count == 4


def test_comfyui_config_checks_the_graph_and_the_bindings(tmp_path: Path) -> None:
    with pytest.raises(ValueError, match="no graph file"):
        ComfyConfig.model_validate(image_cfg(graph=str(tmp_path / "none.json")))
    with pytest.raises(ValueError, match="names no node input"):
        ComfyConfig.model_validate(image_cfg(bindings={"prompt": "99.text"}))
    with pytest.raises(ValueError, match="must bind 'prompt'"):
        ComfyConfig.model_validate(image_cfg(bindings={"seed": "31.seed"}))
    with pytest.raises(ValueError, match="API format"):
        ComfyConfig.model_validate(image_cfg(graph={"1": {"inputs": {}}}))


def test_bind_refuses_a_value_without_a_binding() -> None:
    graph = json.loads((FIXTURES / "comfyui" / "flux-image.json").read_text())
    bound = bind(graph, IMAGE_BINDINGS, {"prompt": "p", "seed": None})
    assert bound["6"]["inputs"]["text"] == "p"
    assert graph["6"]["inputs"]["text"] != "p"
    raises("ai-media.comfyui.binding", lambda: bind(graph, IMAGE_BINDINGS, {"lora": "x"}))


def test_diffusers_maps_params_and_seeds_a_generator() -> None:
    pipes: list[FakePipeline] = []

    def factory(model: str, cfg: DiffusersConfig) -> FakePipeline:
        pipes.append(FakePipeline())
        return pipes[-1]

    driver = DiffusersImageDriver(
        {"model": "stabilityai/sdxl-turbo", "device": "cpu", "steps": 2, "guidance": 0.0},
        pipeline_factory=factory,
        generator_factory=lambda seed, device: seed * 10,
    )
    driver.generate("a fox", ImageParams(width=512, height=768, seed=3, negative_prompt="blur"))
    driver.generate("a fox", ImageParams(steps=8, guidance=2.5))
    assert len(pipes) == 1
    assert pipes[0].calls == [
        {
            "prompt": "a fox",
            "width": 512,
            "height": 768,
            "num_inference_steps": 2,
            "guidance_scale": 0.0,
            "negative_prompt": "blur",
            "generator": 30,
        },
        {
            "prompt": "a fox",
            "width": 1024,
            "height": 1024,
            "num_inference_steps": 8,
            "guidance_scale": 2.5,
        },
    ]


def test_without_the_diffusers_extra_the_first_call_names_the_extra(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # A None entry in sys.modules makes the import fail, as when the extra is not installed.
    monkeypatch.setitem(sys.modules, "torch", None)
    monkeypatch.setitem(sys.modules, "diffusers", None)
    raises(
        "ai-media.extra.missing",
        lambda: load_pipeline("x", DiffusersConfig(model="x")),
    )


def test_with_the_diffusers_extra_the_loader_builds_the_named_pipeline(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[tuple[str, dict[str, Any]]] = []

    class Pipeline:
        @classmethod
        def from_pretrained(cls, model: str, **kwargs: Any) -> "Pipeline":
            calls.append((model, kwargs))
            return cls()

        def to(self, device: str) -> tuple["Pipeline", str]:
            return self, device

    config = DiffusersConfig(model="x")
    torch = types.ModuleType("torch")
    setattr(torch, config.dtype, "the-dtype")
    diffusers = types.ModuleType("diffusers")
    setattr(diffusers, config.pipeline, Pipeline)
    monkeypatch.setitem(sys.modules, "torch", torch)
    monkeypatch.setitem(sys.modules, "diffusers", diffusers)
    pipe, device = load_pipeline("org/model", config)
    assert isinstance(pipe, Pipeline)
    assert device == config.device
    assert calls == [("org/model", {"torch_dtype": "the-dtype", "cache_dir": config.cache_dir})]
