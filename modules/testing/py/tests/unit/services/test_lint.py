from __future__ import annotations

import json
import tomllib
from pathlib import Path

import pytest
from launchwright.testing.services.lint import Baseline, check_files, direct_time_files, main

TEST = "modules/queue/py/tests/unit/test_a.py"
SOURCE = "modules/queue/py/src/launchwright/queue/lease.py"


def write(root: Path, rel: str, code: str) -> Path:
    path = root / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(code)
    return path


def codes(root: Path, rel: str, code: str, baseline: Baseline | None = None) -> list[str]:
    path = write(root, rel, code)
    return [f.code for f in check_files([path], baseline or Baseline(root))]


def test_sleep_zero_passes_and_positive_sleep_fails(tmp_path: Path) -> None:
    ok = "import asyncio\nasync def t():\n    await asyncio.sleep(0)\n"
    bad = "import asyncio\nasync def t():\n    await asyncio.sleep(0.1)\n"
    assert codes(tmp_path, TEST, ok) == []
    assert codes(tmp_path, TEST, bad) == ["lw-test/no-real-sleep"]


def test_time_sleep_in_a_test_fails_with_the_fix(tmp_path: Path) -> None:
    path = write(tmp_path, TEST, "import time\ndef test_x():\n    time.sleep(1)\n")
    [finding] = check_files([path], Baseline(tmp_path))
    assert finding.line == 3
    assert "clock.advance(seconds)" in finding.message


def test_mock_patch_of_launchwright_code_fails(tmp_path: Path) -> None:
    code = 'from unittest import mock\ndef test_x():\n    mock.patch("launchwright.queue.x")\n'
    assert codes(tmp_path, TEST, code) == ["lw-test/no-patch-launchwright"]
    other = 'from unittest import mock\ndef test_x():\n    mock.patch("os.getcwd")\n'
    assert codes(tmp_path, TEST, other) == []


def test_parametrize_over_twelve_rows_fails(tmp_path: Path) -> None:
    def table(n: int) -> str:
        rows = ", ".join(str(i) for i in range(n))
        return f'import pytest\n@pytest.mark.parametrize("v", [{rows}])\ndef test_x(v):\n    pass\n'

    assert codes(tmp_path, TEST, table(12)) == []
    assert codes(tmp_path, TEST, table(13)) == ["lw-test/max-parametrize-rows"]


def test_parametrize_over_a_module_list_of_thirteen_rows_fails(tmp_path: Path) -> None:
    def table(name: str, n: int) -> str:
        rows = ", ".join(str(i) for i in range(n))
        return (
            f"import pytest\nROWS: list[int] = [{rows}]\nSHORT = ({rows[:1]},)\n"
            f'@pytest.mark.parametrize("v", {name})\ndef test_x(v):\n    pass\n'
        )

    assert codes(tmp_path, TEST, table("ROWS", 13)) == ["lw-test/max-parametrize-rows"]
    assert codes(tmp_path, TEST, table("ROWS", 12)) == []
    assert codes(tmp_path, TEST, table("SHORT", 13)) == []
    assert codes(tmp_path, TEST, table("[*ROWS]", 13)) == []


def test_a_file_that_does_not_parse_exits_2_with_the_reason(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    path = write(tmp_path, TEST, "def test_x(:\n    pass\n")
    assert main(["--root", str(tmp_path), str(path)]) == 2
    out = capsys.readouterr()
    assert out.out == ""
    assert "SyntaxError" in out.err
    assert "lint: the check stopped before it read every file" in out.err


def test_random_random_in_a_test_fails(tmp_path: Path) -> None:
    code = "import random\ndef test_x():\n    random.random()\n"
    assert codes(tmp_path, TEST, code) == ["lw-test/no-random"]


def test_flags_each_unseeded_draw_of_random_and_numpy(tmp_path: Path) -> None:
    calls = [
        "import random\nrandom.randint(1, 3)",
        "import random\nrandom.choice([1, 2])",
        "import random as r\nr.shuffle([1, 2])",
        "from random import uniform\nuniform(0, 1)",
        "import random\nrandom.Random()",
        "from random import Random\nRandom()",
        "import random\nrandom.SystemRandom(7)",
        "import numpy as np\nnp.random.rand(3)",
        "from numpy import random as npr\nnpr.default_rng()",
    ]
    for call in calls:
        head, body = call.split("\n")
        code = f"{head}\ndef test_x():\n    {body}\n"
        assert codes(tmp_path, TEST, code) == ["lw-test/no-random"], call


def test_passes_a_seeded_random_and_a_seeded_numpy_generator(tmp_path: Path) -> None:
    code = (
        "import random\nimport numpy as np\n"
        "def test_x(seed):\n"
        "    random.Random(7).randint(1, 3)\n"
        "    random.Random(seed)\n"
        "    np.random.default_rng(7).random()\n"
    )
    assert codes(tmp_path, TEST, code) == []


def test_time_time_in_module_source_fails_outside_the_baseline(tmp_path: Path) -> None:
    code = "import time\ndef now():\n    return time.time()\n"
    assert codes(tmp_path, SOURCE, code) == ["lw/no-direct-time"]
    listed = Baseline(tmp_path, direct_time={SOURCE})
    assert codes(tmp_path, SOURCE, code, listed) == []


def test_every_direct_time_call_of_module_source_is_found(tmp_path: Path) -> None:
    code = (
        "import asyncio, time\n"
        "from datetime import datetime\n"
        "from time import sleep\n"
        "async def f(n):\n"
        "    datetime.now(); datetime.utcnow(); sleep(1); await asyncio.sleep(n)\n"
        "    await asyncio.sleep(0)\n"
    )
    assert codes(tmp_path, SOURCE, code) == ["lw/no-direct-time"] * 4


def test_the_kernel_clock_is_exempt_by_rule(tmp_path: Path) -> None:
    rel = "modules/kernel/py/src/launchwright/kernel/clock.py"
    assert codes(tmp_path, rel, "import time\nx = time.time()\n") == []


def test_a_file_outside_tiers_and_source_is_ignored(tmp_path: Path) -> None:
    assert codes(tmp_path, "tools/x.py", "import time\ntime.sleep(1)\n") == []


def test_direct_time_files_lists_the_sources_for_the_baseline(tmp_path: Path) -> None:
    write(tmp_path, SOURCE, "import time\nx = time.time()\n")
    write(tmp_path, "modules/queue/py/src/launchwright/queue/clean.py", "x = 1\n")
    write(tmp_path, "tests-baseline.json", json.dumps({"directTime": []}))
    assert direct_time_files(tmp_path) == [SOURCE]


def test_ruff_preset_bans_the_skip_marks_with_the_fix() -> None:
    repo = Path(__file__).resolve().parents[6]
    config = tomllib.loads((repo / "skeleton" / "ruff.toml").read_text())
    banned = config["lint"]["flake8-tidy-imports"]["banned-api"]
    assert "TID251" in config["lint"]["select"]
    for name in ("pytest.mark.skip", "pytest.mark.skipif", "pytest.skip", "time.sleep"):
        assert name in banned
    assert "move the test to the live tier" in banned["pytest.mark.skip"]["msg"]
    assert "strict=True" in banned["pytest.mark.skipif"]["msg"]


def test_importorskip_in_a_test_fails_with_the_fix(tmp_path: Path) -> None:
    code = 'import pytest\ndef test_x():\n    pytest.importorskip("numpy")\n'
    path = write(tmp_path, TEST, code)
    [finding] = check_files([path], Baseline(tmp_path))
    assert finding.code == "lw-test/no-skip"
    assert "install the dependency" in finding.message


def test_monotonic_and_perf_counter_in_module_source_fail(tmp_path: Path) -> None:
    code = "import time\nfrom time import perf_counter\na = time.monotonic()\nb = perf_counter()\n"
    assert codes(tmp_path, SOURCE, code) == ["lw/no-direct-time"] * 2


NAME = "def test_refuses_a_port_that_another_checkout_holds():\n"


def test_flags_a_docstring_that_restates_the_test_name(tmp_path: Path) -> None:
    for doc in (
        "Refuses the port that another checkout holds.",
        "Test that it refuses a port.",
        "Test.",
    ):
        path = write(tmp_path, TEST, f'{NAME}    """{doc}"""\n    pass\n')
        [finding] = check_files([path], Baseline(tmp_path))
        assert (finding.code, finding.line) == ("lw-test/no-restated-name", 2), doc
        assert "delete the docstring, or say what the name cannot" in finding.message


def test_flags_a_restating_docstring_of_a_method_of_a_test_class(tmp_path: Path) -> None:
    code = 'class TestPorts:\n    def test_frees_the_port(self):\n        """Frees the port."""\n'
    assert codes(tmp_path, TEST, code) == ["lw-test/no-restated-name"]


def test_passes_a_docstring_that_adds_a_fact_to_the_name(tmp_path: Path) -> None:
    doc = '"""The lease file of the other checkout names the port, so the claim fails."""'
    assert codes(tmp_path, TEST, f"{NAME}    {doc}\n    pass\n") == []
    assert codes(tmp_path, TEST, f"{NAME}    pass\n") == []
    assert codes(tmp_path, TEST, 'def helper_port():\n    """Helper port."""\n') == []
