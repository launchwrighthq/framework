import pytest
from launchwright.gpu_image.services.tree import ignored_by_docker

LOCK = ".lw/gpu-image/pool.weights.lock"


@pytest.mark.parametrize(
    ("text", "ignored"),
    [
        ("", False),
        ("# .lw\nnode_modules\n", False),
        (".lw\n", True),
        ("/.lw/\n", True),
        (".lw/gpu-image\n", True),
        ("**/*.lock\n", True),
        ("*.lock\n", False),
        (".lw/*/*.lock\n", True),
        ("**\n", True),
        (".lw\n!.lw/gpu-image\n", False),
        (".lw\n!.lw/gpu-image/*.weights.lock\n", False),
        ("!.lw\n.lw/gpu-image/pool.weights.loc?\n", True),
    ],
)
def test_reads_the_rules_of_a_dockerignore_file_in_order(text: str, ignored: bool) -> None:
    assert ignored_by_docker(LOCK, text) is ignored
