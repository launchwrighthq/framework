import json
import re

import pytest

pytest_plugins = ["pytester"]


def order_of(result: pytest.RunResult) -> list[str]:
    """The test node IDs in the order that a verbose run printed them."""
    return [m.group(1) for line in result.outlines if (m := re.match(r"^(\S+::\S+) PASSED", line))]


def test_adds_the_tier_marker_from_the_folder(inner: pytest.Pytester) -> None:
    for tier in ("unit", "contract", "integration", "guards"):
        inner.makefile(
            ".py",
            **{
                f"tests/{tier}/test_{tier}_marker": f"""
                    def test_has_marker(request):
                        names = [m.name for m in request.node.iter_markers()]
                        assert "{tier}" in names
                """
            },
        )
    result = inner.runpytest_subprocess()
    result.assert_outcomes(passed=4)


def test_fails_collection_for_a_file_outside_a_tier_folder(inner: pytest.Pytester) -> None:
    inner.makefile(".py", **{"tests/test_flat": "def test_one():\n    assert True\n"})
    result = inner.runpytest_subprocess()
    assert result.ret == pytest.ExitCode.INTERRUPTED
    result.stdout.fnmatch_lines(["*testing.layout*tests/test_flat.py*tests/<tier>/*"])


def test_keeps_a_file_outside_a_tier_folder_in_a_plain_pytest_run(
    inner: pytest.Pytester, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("LW_TEST_RUN")
    inner.makefile(
        ".py",
        **{
            "tests/test_flat": """
                import pytest

                def test_one():
                    assert True

                def test_two():
                    pytest.skip("not on this machine")
            """
        },
    )
    result = inner.runpytest_subprocess()
    result.assert_outcomes(passed=1, skipped=1)


def test_checks_the_layout_of_a_plain_run_with_the_lw_strict_ini_option(
    inner: pytest.Pytester, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("LW_TEST_RUN")
    inner.makeini("[pytest]\nlw_strict = true\n")
    inner.makefile(".py", **{"tests/test_flat": "def test_one():\n    assert True\n"})
    result = inner.runpytest_subprocess()
    assert result.ret == pytest.ExitCode.INTERRUPTED
    result.stdout.fnmatch_lines(["*testing.layout*tests/test_flat.py*tests/<tier>/*"])


def test_fails_collection_for_a_computed_parametrize_table_over_the_limit(
    inner: pytest.Pytester,
) -> None:
    inner.makeini("[pytest]\nlw_parametrize_rows = true\n")
    inner.makefile(
        ".py",
        **{
            "tests/unit/test_table": """
                import pytest

                def rows():
                    return [(i, i * 2) for i in range(60)]

                @pytest.mark.parametrize(("value", "double"), rows())
                def test_doubles(value, double):
                    assert value * 2 == double
            """
        },
    )
    result = inner.runpytest_subprocess()
    assert result.ret == pytest.ExitCode.INTERRUPTED
    result.stdout.fnmatch_lines(
        ["*testing.parametrize.rows*test_doubles has a parametrize table of 60 rows*sweep*"]
    )


def test_keeps_a_computed_parametrize_table_without_the_row_option(
    inner: pytest.Pytester,
) -> None:
    inner.makefile(
        ".py",
        **{
            "tests/unit/test_table": """
                import pytest

                @pytest.mark.parametrize("value", list(range(60)))
                def test_counts(value):
                    assert value >= 0
            """
        },
    )
    result = inner.runpytest_subprocess()
    assert result.ret == pytest.ExitCode.OK


def test_keeps_a_large_table_in_the_contract_tier(inner: pytest.Pytester) -> None:
    inner.makeini("[pytest]\nlw_parametrize_rows = true\n")
    inner.makefile(
        ".py",
        **{
            "tests/contract/test_kind": """
                import pytest

                @pytest.mark.parametrize("case", list(range(60)))
                def test_case(case):
                    assert case >= 0
            """
        },
    )
    result = inner.runpytest_subprocess()
    assert result.ret == pytest.ExitCode.OK


def test_refuses_a_hand_written_tier_marker(inner: pytest.Pytester) -> None:
    inner.makefile(
        ".py",
        **{
            "tests/unit/test_hand": """
                import pytest

                @pytest.mark.integration
                def test_one():
                    assert True
            """
        },
    )
    result = inner.runpytest_subprocess()
    assert result.ret == pytest.ExitCode.INTERRUPTED
    result.stdout.fnmatch_lines(["*testing.layout*test_one*marks itself integration*"])


def test_orders_files_heaviest_first_from_the_durations_file(
    inner: pytest.Pytester, monkeypatch: pytest.MonkeyPatch
) -> None:
    for name in ("light", "heavy", "middle", "fresh"):
        inner.makefile(".py", **{f"tests/unit/test_{name}": "def test_one():\n    assert True\n"})
    durations = inner.path / "durations.json"
    durations.write_text(
        json.dumps(
            {
                "files": [
                    {"path": "tests/unit/test_light.py", "durationMs": 10},
                    {"path": "tests/unit/test_heavy.py", "durationMs": 900},
                    {"path": "tests/unit/test_middle.py", "durationMs": 200},
                ]
            }
        )
    )
    monkeypatch.setenv("LW_TEST_DURATIONS", str(durations))
    result = inner.runpytest_subprocess("-v")
    assert [n.split("::")[0] for n in order_of(result)] == [
        "tests/unit/test_fresh.py",
        "tests/unit/test_heavy.py",
        "tests/unit/test_middle.py",
        "tests/unit/test_light.py",
    ]


def test_shuffles_tests_inside_a_file_with_the_seed(
    inner: pytest.Pytester, monkeypatch: pytest.MonkeyPatch
) -> None:
    body = "".join(f"def test_case_{i}():\n    assert True\n\n" for i in range(8))
    inner.makefile(".py", **{"tests/unit/test_a": body, "tests/unit/test_b": body})
    first = order_of(inner.runpytest_subprocess("-v"))
    again = order_of(inner.runpytest_subprocess("-v"))
    monkeypatch.setenv("LW_TEST_SEED", "2")
    other = order_of(inner.runpytest_subprocess("-v"))

    assert first == again
    assert first != other
    assert sorted(first) == sorted(other)
    in_file_order = [f"tests/unit/test_a.py::test_case_{i}" for i in range(8)]
    assert first[:8] != in_file_order
    assert {n.split("::")[0] for n in first[:8]} == {"tests/unit/test_a.py"}
    assert {n.split("::")[0] for n in other[:8]} == {"tests/unit/test_a.py"}


def test_prints_the_seed_and_the_worker_count_in_the_header(inner: pytest.Pytester) -> None:
    inner.makefile(".py", **{"tests/unit/test_a": "def test_one(seed):\n    assert seed == 1\n"})
    result = inner.runpytest_subprocess()
    result.stdout.fnmatch_lines(["lw: seed 1, workers 1 (*LW_TEST_WORKERS 0*)"])
    result.assert_outcomes(passed=1)


def test_fails_collection_when_workers_collect_different_test_lists(inner: pytest.Pytester) -> None:
    inner.makefile(
        ".py",
        **{
            "tests/unit/test_random_id": """
                import os
                import pytest

                @pytest.mark.parametrize("value", [os.urandom(4).hex()])
                def test_one(value):
                    assert value
            """
        },
    )
    result = inner.runpytest_subprocess("-n", "2")
    assert result.ret != pytest.ExitCode.OK
    result.stdout.fnmatch_lines(
        ["*Different tests were collected*", "*test_random_id.py::test_one*"]
    )


def test_uses_the_signal_timeout_method_with_300_seconds(inner: pytest.Pytester) -> None:
    inner.makefile(
        ".py",
        **{
            "tests/unit/test_timeout": """
                def test_reads_the_timeout(request):
                    from pytest_timeout import _get_item_settings
                    settings = _get_item_settings(request.node)
                    assert (settings.timeout, settings.method) == (300, "signal")
            """,
        },
    )
    result = inner.runpytest_subprocess()
    result.assert_outcomes(passed=1)


def test_fails_collection_for_an_xfail_without_strict(inner: pytest.Pytester) -> None:
    inner.makefile(
        ".py",
        **{
            "tests/unit/test_loose": """
                import pytest

                @pytest.mark.xfail(reason="T12: known defect")
                def test_one():
                    assert False
            """
        },
    )
    result = inner.runpytest_subprocess()
    assert result.ret == pytest.ExitCode.INTERRUPTED
    result.stdout.fnmatch_lines(["*testing.skip*test_one*strict=True*"])


def test_fails_collection_for_an_xfail_without_a_spec_id(inner: pytest.Pytester) -> None:
    inner.makefile(
        ".py",
        **{
            "tests/unit/test_reason": """
                import pytest

                @pytest.mark.xfail(strict=True, reason="flaky on CI")
                def test_one():
                    assert False
            """
        },
    )
    result = inner.runpytest_subprocess()
    assert result.ret == pytest.ExitCode.INTERRUPTED
    result.stdout.fnmatch_lines(["*testing.skip*test_one*SPEC-ID: text*"])


def test_accepts_a_strict_xfail_with_a_spec_id_that_fails(inner: pytest.Pytester) -> None:
    inner.makefile(
        ".py",
        **{
            "tests/unit/test_known": """
                import pytest

                @pytest.mark.xfail(strict=True, reason="T12: rounding is off by one")
                def test_one():
                    assert 1 == 2
            """
        },
    )
    result = inner.runpytest_subprocess()
    result.assert_outcomes(xfailed=1)


def test_fails_the_run_when_a_strict_xfail_passes(inner: pytest.Pytester) -> None:
    inner.makefile(
        ".py",
        **{
            "tests/unit/test_fixed": """
                import pytest

                @pytest.mark.xfail(strict=True, reason="T12: rounding is off by one")
                def test_one():
                    assert 1 == 1
            """
        },
    )
    result = inner.runpytest_subprocess()
    result.assert_outcomes(failed=1)


def test_fails_collection_for_a_strict_xfail_that_never_runs(inner: pytest.Pytester) -> None:
    inner.makefile(
        ".py",
        **{
            "tests/unit/test_notrun": """
                import pytest

                @pytest.mark.xfail(strict=True, run=False, reason="T12: rounding is off by one")
                def test_one():
                    assert 1 == 1
            """
        },
    )
    result = inner.runpytest_subprocess()
    assert result.ret == pytest.ExitCode.INTERRUPTED
    result.stdout.fnmatch_lines(["*testing.skip*test_one*run=False*"])


def test_fails_a_strict_xfail_that_a_fixture_adds_with_run_false(inner: pytest.Pytester) -> None:
    inner.makefile(
        ".py",
        **{
            "tests/unit/test_late": """
                import pytest

                @pytest.fixture
                def known(request):
                    request.node.add_marker(
                        pytest.mark.xfail(strict=True, run=False, reason="T12: rounding")
                    )

                def test_one(known):
                    assert 1 == 1
            """
        },
    )
    result = inner.runpytest_subprocess()
    result.assert_outcomes(failed=1)
    result.stdout.fnmatch_lines(["*testing.skip*test_one*never ran*"])


def test_collects_no_live_test_without_its_provider(inner: pytest.Pytester) -> None:
    inner.makefile(
        ".py",
        **{
            "tests/live/test_stripe": """
                from launchwright.testing import live

                @live("stripe")
                def test_refunds_a_charge():
                    assert True
            """
        },
    )
    without = inner.runpytest_subprocess()
    assert without.ret == pytest.ExitCode.NO_TESTS_COLLECTED
    assert "skipped" not in without.stdout.str()
    assert "deselected" not in without.stdout.str()
    with_provider = inner.runpytest_subprocess("--live", "stripe")
    with_provider.assert_outcomes(passed=1)


def test_fails_collection_for_a_live_test_without_a_provider(inner: pytest.Pytester) -> None:
    inner.makefile(".py", **{"tests/live/test_bare": "def test_one():\n    assert True\n"})
    result = inner.runpytest_subprocess("--live", "stripe")
    assert result.ret == pytest.ExitCode.INTERRUPTED
    result.stdout.fnmatch_lines(["*testing.layout*test_one*live(*"])


# The marker name stays out of a plain call: lw test reads a literal call in this file as a
# capability that this file needs.
NEEDS = "needs"
FAKE_PROBES = """
    from launchwright.testing.services import capabilities

    capabilities.PROBES.update(
        nft=capabilities.fake_probe(), ip=capabilities.fake_probe("no ip on PATH")
    )
"""


def needs_file(*names: str) -> str:
    args = ", ".join(f'"{n}"' for n in names)
    return f"""
        import pytest

        @pytest.mark.{NEEDS}({args})
        def test_uses_the_host():
            assert True

        def test_needs_nothing():
            assert True
    """


def test_fails_the_run_at_collection_when_the_host_lacks_a_capability(
    inner: pytest.Pytester, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("LW_TEST_CAPABILITIES", raising=False)
    inner.makeconftest(FAKE_PROBES)
    inner.makefile(".py", **{"tests/integration/test_net": needs_file("nft", "ip")})
    result = inner.runpytest_subprocess()
    assert result.ret == pytest.ExitCode.USAGE_ERROR
    result.stderr.fnmatch_lines(
        [
            "*testing.capability.missing*ip: no ip on PATH "
            "(needed by tests/integration/test_net.py::test_uses_the_host)*never skips*"
        ]
    )


def test_runs_a_test_whose_capabilities_the_host_has(
    inner: pytest.Pytester, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("LW_TEST_CAPABILITIES", raising=False)
    inner.makeconftest(FAKE_PROBES)
    inner.makefile(".py", **{"tests/integration/test_net": needs_file("nft")})
    result = inner.runpytest_subprocess()
    result.assert_outcomes(passed=2)


def test_takes_a_capability_that_lw_test_found_present_without_a_probe(
    inner: pytest.Pytester, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("LW_TEST_CAPABILITIES", "ip")
    inner.makeconftest(FAKE_PROBES)
    inner.makefile(".py", **{"tests/integration/test_net": needs_file("ip")})
    result = inner.runpytest_subprocess()
    result.assert_outcomes(passed=2)


def test_fails_the_run_for_a_capability_with_no_probe(inner: pytest.Pytester) -> None:
    inner.makefile(".py", **{"tests/unit/test_gpu": needs_file("gpu")})
    result = inner.runpytest_subprocess()
    assert result.ret == pytest.ExitCode.USAGE_ERROR
    result.stderr.fnmatch_lines(["*testing.capability.unknown*gpu (needed by*"])
