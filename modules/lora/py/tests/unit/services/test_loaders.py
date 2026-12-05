import json
from pathlib import Path
from typing import Any

from launchwright.lora import LoaderCall, LoraUse, apply_plan, comfyui_insert, diffusers_plan
from launchwright.lora.testing import raises

GRAPH = Path(__file__).resolve().parents[4] / "fixtures" / "comfyui" / "flux-image.json"

STYLE = LoraUse("/weights/lora/style.safetensors", "style", 0.8, "flux-dev")
FACE = LoraUse("/weights/lora/face.safetensors", "face", 1.0, "flux-dev")


class Pipe:
    """A diffusers pipeline stand-in that records the calls."""

    def __init__(self) -> None:
        self.calls: list[tuple[str, tuple[Any, ...], dict[str, Any]]] = []

    def _record(self, name: str) -> Any:
        def call(*args: Any, **kwargs: Any) -> None:
            self.calls.append((name, args, kwargs))

        return call

    def __getattr__(self, name: str) -> Any:
        if name in {"load_lora_weights", "set_adapters", "fuse_lora"}:
            return self._record(name)
        raise AttributeError(name)


def test_the_diffusers_plan_loads_named_adapters_and_sets_their_weights() -> None:
    plan = diffusers_plan([STYLE, FACE], base="flux-dev")
    assert plan == [
        LoaderCall(
            "load_lora_weights",
            ("/weights/lora",),
            {"weight_name": "style.safetensors", "adapter_name": "style"},
        ),
        LoaderCall(
            "load_lora_weights",
            ("/weights/lora",),
            {"weight_name": "face.safetensors", "adapter_name": "face"},
        ),
        LoaderCall("set_adapters", (["style", "face"],), {"adapter_weights": [0.8, 1.0]}),
    ]
    fused = diffusers_plan([STYLE], fuse=True)
    assert fused[-1] == LoaderCall("fuse_lora", (), {"adapter_names": ["style"]})


def test_apply_plan_makes_the_calls_on_the_pipeline() -> None:
    pipe = Pipe()
    apply_plan(pipe, diffusers_plan([STYLE]))
    assert [name for name, _, _ in pipe.calls] == ["load_lora_weights", "set_adapters"]
    assert pipe.calls[0][2] == {"weight_name": "style.safetensors", "adapter_name": "style"}
    raises("lora.loader.method", lambda: apply_plan(object(), diffusers_plan([STYLE])))


def test_the_loaders_check_the_base_and_the_adapter_names() -> None:
    raises("lora.base.mismatch", lambda: diffusers_plan([STYLE], base="sdxl"))
    raises("lora.loader.adapter", lambda: diffusers_plan([STYLE, STYLE]))
    raises("lora.loader.empty", lambda: comfyui_insert({}, []))
    raises(
        "lora.base.unknown", lambda: diffusers_plan([LoraUse("/a.safetensors", "a", base="sd9")])
    )
    # A LoRA without a base is not checked.
    assert (
        diffusers_plan([LoraUse("/a.safetensors", "a")], base="sdxl")[0].method
        == "load_lora_weights"
    )


def test_comfyui_insert_chains_the_loras_after_the_model_loader() -> None:
    graph = json.loads(GRAPH.read_text())
    before = json.dumps(graph, sort_keys=True)
    out = comfyui_insert(graph, [STYLE, FACE], base="flux-dev")
    assert json.dumps(graph, sort_keys=True) == before, "the input graph stays as it was"
    assert out["34"] == {
        "inputs": {"model": ["30", 0], "lora_name": STYLE.path, "strength_model": 0.8},
        "class_type": "LoraLoaderModelOnly",
        "_meta": {"title": "style"},
    }
    assert out["35"]["inputs"]["model"] == ["34", 0]
    assert out["35"]["inputs"]["lora_name"] == FACE.path
    # The sampler reads the end of the chain. CLIP and VAE still read the checkpoint loader.
    assert out["31"]["inputs"]["model"] == ["35", 0]
    assert out["6"]["inputs"]["clip"] == ["30", 1]
    assert out["8"]["inputs"]["vae"] == ["30", 2]
    assert set(out) - set(graph) == {"34", "35"}


def test_comfyui_insert_takes_a_named_model_node_and_refuses_a_guess() -> None:
    graph = {
        "1": {"class_type": "UNETLoader", "inputs": {"unet_name": "a.safetensors"}},
        "2": {"class_type": "UNETLoader", "inputs": {"unet_name": "b.safetensors"}},
        "3": {"class_type": "ModelSamplingFlux", "inputs": {"model": ["2", 0]}},
        "4": {"class_type": "KSampler", "inputs": {"model": ["1", 0]}},
    }
    error = raises("lora.comfyui.model-node", lambda: comfyui_insert(graph, [STYLE]))
    assert error.context["candidates"] == ["1", "2"]
    out = comfyui_insert(graph, [STYLE], model_node="2")
    assert out["3"]["inputs"]["model"] == ["5", 0]
    assert out["4"]["inputs"]["model"] == ["1", 0]
    raises("lora.comfyui.model-node", lambda: comfyui_insert(graph, [STYLE], model_node="9"))
