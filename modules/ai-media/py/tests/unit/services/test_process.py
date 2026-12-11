from launchwright.ai_media.services.process import child_env

BASE = {
    "PATH": "/usr/bin",
    "LW_BROKER_TOKEN": "synthetic-broker-token",
    "AWS_REGION": "eu-central-1",
    "AWS_SECRET_ACCESS_KEY": "synthetic-secret",
    "AWSOME": "kept",
}


def test_child_env_drops_each_withheld_name_and_each_name_of_a_withheld_prefix() -> None:
    env = child_env(BASE, ["LW_BROKER_TOKEN", "AWS_*"], {})
    assert env == {"PATH": "/usr/bin", "AWSOME": "kept"}


def test_child_env_adds_the_extra_variables_after_it_withholds() -> None:
    env = child_env(BASE, ["AWS_*"], {"AWS_REGION": "us-east-1", "COMFY_MODE": "gpu"})
    assert env == {
        "PATH": "/usr/bin",
        "LW_BROKER_TOKEN": "synthetic-broker-token",
        "AWSOME": "kept",
        "AWS_REGION": "us-east-1",
        "COMFY_MODE": "gpu",
    }


def test_child_env_keeps_the_base_mapping_unchanged() -> None:
    base = dict(BASE)
    child_env(base, ["PATH"], {"COMFY_MODE": "gpu"})
    assert base == BASE


def test_child_env_keeps_only_the_allowed_names_and_prefixes() -> None:
    env = child_env(BASE, [], {"COMFY_MODE": "gpu"}, ["PATH", "AWS_R*"])
    assert env == {"PATH": "/usr/bin", "AWS_REGION": "eu-central-1", "COMFY_MODE": "gpu"}
