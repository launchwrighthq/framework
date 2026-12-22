import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.lora import DEFAULT_BASES, LOADERS, MUSUBI_ARCHS, TRAINERS, BaseTable
from launchwright.lora.testing import raises


def test_every_default_base_names_known_trainers_and_loaders() -> None:
    for base in DEFAULT_BASES.values():
        assert base.trainers, base.key
        assert base.trainers <= TRAINERS, base.key
        assert base.loaders, base.key
        assert base.loaders <= LOADERS, base.key
        if "musubi-tuner" in base.trainers:
            assert base.musubi["arch"] in MUSUBI_ARCHS, base.key
        if "ai-toolkit" in base.trainers:
            assert "arch" in base.ai_toolkit, base.key


def test_the_table_maps_a_base_to_its_trainers_and_loaders() -> None:
    table = BaseTable()
    assert table.trainers_for("qwen-image") == ["ai-toolkit", "musubi-tuner"]
    assert table.trainers_for("wan-2.2-i2v-a14b") == ["musubi-tuner"]
    assert table.loaders_for("sdxl") == ["comfyui", "diffusers"]
    assert table.check_trainer("sdxl", "ai-toolkit").target == "image"
    assert table.check_trainer("sdxl", "fake").key == "sdxl"
    assert table.check_loader("hunyuan-video", "comfyui").target == "video"


def test_the_table_refuses_an_unknown_base_and_an_unsupported_pair() -> None:
    table = BaseTable()
    assert raises("lora.base.unknown", lambda: table.get("sd3")).context["base"] == "sd3"
    error = raises("lora.base.unsupported", lambda: table.check_trainer("sdxl", "musubi-tuner"))
    assert error.context == {"base": "sdxl", "trainer": "musubi-tuner", "trainers": ["ai-toolkit"]}
    only_comfy = BaseTable.with_overrides(
        {"ltx": {"target": "video", "trainers": [], "loaders": ["comfyui"]}}
    )
    raises("lora.loader.unsupported", lambda: only_comfy.check_loader("ltx", "diffusers"))


def test_config_adds_and_replaces_entries() -> None:
    table = BaseTable.with_overrides(
        {
            "sdxl": {
                "trainers": ["ai-toolkit"],
                "loaders": ["comfyui"],
                "aiToolkit": {"arch": "sdxl", "x": 1},
                "noiseScheduler": "ddpm",
            },
            "chroma": {"trainers": ["ai-toolkit"], "aiToolkit": {"arch": "chroma"}},
        }
    )
    assert table.loaders_for("sdxl") == ["comfyui"]
    assert table.get("sdxl").ai_toolkit == {"arch": "sdxl", "x": 1}
    assert table.get("sdxl").noise_scheduler == "ddpm"
    assert table.get("chroma").noise_scheduler == "flowmatch"
    assert table.get("chroma").loaders == frozenset({"diffusers", "comfyui"})
    assert BaseTable().loaders_for("sdxl") == ["comfyui", "diffusers"]


@pytest.mark.parametrize(
    "entry",
    [
        {"trainers": ["kohya"]},
        {"loaders": ["a1111"]},
        {"target": "audio"},
        {"trainers": ["musubi-tuner"], "musubi": {"arch": "ltx"}},
        {"noiseScheduler": ""},
        {"noiseScheduler": 1},
    ],
)
def test_config_refuses_a_bad_entry(entry: dict[str, object]) -> None:
    with pytest.raises(LaunchwrightError) as caught:
        BaseTable.with_overrides({"bad": entry})
    assert caught.value.code == "lora.base.invalid"
    assert caught.value.context["base"] == "bad"
