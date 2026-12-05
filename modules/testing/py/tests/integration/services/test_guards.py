import json

import pytest

pytest_plugins = ["pytester"]

ALLOWED_ENV = (
    "{'PATH', 'HOME', 'TMPDIR', 'TZ', 'LANG', 'CI', 'DEVBOX_TOKENS', 'PYTEST_XDIST_WORKER',"
    " 'PYTEST_XDIST_WORKER_COUNT', 'VITEST_POOL_ID', 'VITEST_WORKER_ID', 'PYTEST_CURRENT_TEST'}"
)


def test_refuses_a_socket_to_a_public_host(inner: pytest.Pytester) -> None:
    inner.makefile(
        ".py",
        **{
            "tests/unit/test_net": """
                import socket
                import pytest
                from launchwright.kernel import LaunchwrightError

                def test_create_connection():
                    with pytest.raises(LaunchwrightError) as caught:
                        socket.create_connection(("example.com", 443))
                    assert caught.value.code == "testing.network"
                    assert "example.com:443" in caught.value.message
                    assert "recorded_http" in caught.value.message

                def test_connect():
                    sock = socket.socket()
                    with pytest.raises(LaunchwrightError):
                        sock.connect(("93.184.215.14", 80))
                    sock.close()

                def test_getaddrinfo():
                    with pytest.raises(LaunchwrightError):
                        socket.getaddrinfo("api.stripe.com", 443)
            """
        },
    )
    inner.runpytest_subprocess().assert_outcomes(passed=3)


def test_passes_a_loopback_socket(inner: pytest.Pytester) -> None:
    inner.makefile(
        ".py",
        **{
            "tests/unit/test_loop": """
                import socket

                def test_loopback():
                    server = socket.create_server(("127.0.0.1", 0))
                    port = server.getsockname()[1]
                    client = socket.create_connection(("localhost", port))
                    client.close()
                    server.close()
            """
        },
    )
    inner.runpytest_subprocess().assert_outcomes(passed=1)


def test_refuses_a_test_service_port_in_the_unit_tier(
    inner: pytest.Pytester, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("LW_TEST_DATABASE_URL", "postgresql://lw:lw@127.0.0.1:55432/lw_test")
    inner.makefile(
        ".py",
        **{
            "tests/unit/test_db": """
                import socket
                import pytest
                from launchwright.kernel import LaunchwrightError

                def test_service_port():
                    with pytest.raises(LaunchwrightError) as caught:
                        socket.create_connection(("127.0.0.1", 55432))
                    assert "tests/integration/" in caught.value.message
            """
        },
    )
    inner.runpytest_subprocess().assert_outcomes(passed=1)


def test_refuses_psycopg_to_a_public_host_before_libpq_runs(inner: pytest.Pytester) -> None:
    inner.makefile(
        ".py",
        **{
            "tests/integration/test_pg": """
                import psycopg
                import pytest
                from launchwright.kernel import LaunchwrightError

                def test_sync():
                    with pytest.raises(LaunchwrightError) as caught:
                        psycopg.connect("host=db.example.com dbname=x")
                    assert caught.value.code == "testing.network"
                    assert "db.example.com:5432" in caught.value.message

                async def test_async():
                    with pytest.raises(LaunchwrightError):
                        await psycopg.AsyncConnection.connect(host="db.example.com", port=6543)
            """
        },
    )
    inner.runpytest_subprocess().assert_outcomes(passed=2)


def test_refuses_a_child_process_in_the_unit_tier(inner: pytest.Pytester) -> None:
    inner.makefile(
        ".py",
        **{
            "tests/unit/test_proc": """
                import subprocess
                import pytest
                from launchwright.kernel import LaunchwrightError

                def test_popen():
                    with pytest.raises(LaunchwrightError) as caught:
                        subprocess.Popen(["git", "status"])
                    assert caught.value.code == "testing.process"
                    assert "git" in caught.value.message
                    assert "tests/integration/" in caught.value.message
            """
        },
    )
    inner.runpytest_subprocess().assert_outcomes(passed=1)


def test_allows_only_listed_binaries_in_the_integration_tier(
    inner: pytest.Pytester, monkeypatch: pytest.MonkeyPatch
) -> None:
    # testing.binaries holds the binaries of a root without module.toml only.
    monkeypatch.setenv("LW_TEST_BINARIES", "git")
    (inner.path / "module.toml").write_text('name = "demo"\n\n[testing]\nbinaries = ["true>=1"]\n')
    inner.makefile(
        ".py",
        **{
            "tests/integration/test_bins": """
                import subprocess
                import sys
                import pytest
                from launchwright.kernel import LaunchwrightError

                def test_python_and_listed_binary():
                    subprocess.run([sys.executable, "-c", "pass"], check=True)
                    subprocess.run(["true"], check=True)

                def test_unlisted_binary():
                    with pytest.raises(LaunchwrightError) as caught:
                        subprocess.run(["git", "status"])
                    assert caught.value.code == "testing.process"
                    assert "[testing] binaries" in caught.value.message
            """
        },
    )
    inner.runpytest_subprocess().assert_outcomes(passed=2)


def test_refuses_a_multiprocessing_child_in_the_unit_tier(inner: pytest.Pytester) -> None:
    inner.makefile(
        ".py",
        **{
            "tests/unit/test_mp": """
                import multiprocessing
                from concurrent.futures import ProcessPoolExecutor
                import pytest
                from launchwright.kernel import LaunchwrightError

                @pytest.mark.parametrize("method", ["spawn", "forkserver"])
                def test_process(method):
                    child = multiprocessing.get_context(method).Process(target=print)
                    with pytest.raises(LaunchwrightError) as caught:
                        child.start()
                    assert caught.value.code == "testing.process"
                    assert "multiprocessing" in caught.value.message

                def test_pool():
                    context = multiprocessing.get_context("spawn")
                    with ProcessPoolExecutor(1, mp_context=context) as pool:
                        with pytest.raises(LaunchwrightError) as caught:
                            pool.submit(print).result()
                    assert caught.value.code == "testing.process"
            """
        },
    )
    inner.runpytest_subprocess().assert_outcomes(passed=3)


def test_checks_the_command_of_a_shell_against_the_listed_binaries(
    inner: pytest.Pytester,
) -> None:
    (inner.path / "module.toml").write_text(
        'name = "demo"\n\n[testing]\nbinaries = ["sh", "true>=1"]\n'
    )
    inner.makefile(
        ".py",
        **{
            "tests/integration/test_shell": """
                import subprocess
                import pytest
                from launchwright.kernel import LaunchwrightError

                def test_listed_command():
                    subprocess.run("true", shell=True, check=True)
                    subprocess.run(["sh", "-c", "true"], check=True)

                @pytest.mark.parametrize("argv", ["git status", ["sh", "-c", "git status"]])
                def test_unlisted_command(argv):
                    with pytest.raises(LaunchwrightError) as caught:
                        subprocess.run(argv, shell=isinstance(argv, str))
                    assert caught.value.code == "testing.process"
                    assert "Test started git," in caught.value.message
            """
        },
    )
    inner.runpytest_subprocess().assert_outcomes(passed=3)


def test_checks_each_command_of_a_shell_script_past_keywords_and_builtins(
    inner: pytest.Pytester,
) -> None:
    (inner.path / "module.toml").write_text('name = "demo"\n\n[testing]\nbinaries = ["git"]\n')
    inner.makefile(
        ".py",
        **{
            "tests/integration/test_script": """
                import subprocess
                import pytest
                from launchwright.kernel import LaunchwrightError

                @pytest.mark.parametrize(
                    "script", ["if true; then git status; fi", "FOO=1 git log"]
                )
                def test_listed_command_after_a_keyword(script):
                    subprocess.run(["sh", "-c", script], capture_output=True)

                def test_unlisted_later_command():
                    with pytest.raises(LaunchwrightError) as caught:
                        subprocess.run(["sh", "-c", "set -e; curl x"])
                    assert caught.value.code == "testing.process"
                    assert "Test started curl," in caught.value.message

                def test_command_from_a_variable():
                    with pytest.raises(LaunchwrightError) as caught:
                        subprocess.run(["sh", "-c", "$TOOL run"])
                    assert caught.value.code == "testing.process"
                    assert "'$TOOL run'" in caught.value.message
            """
        },
    )
    inner.runpytest_subprocess().assert_outcomes(passed=4)


def test_allows_the_testing_binaries_of_a_root_without_module_toml(
    inner: pytest.Pytester, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("LW_TEST_BINARIES", "true>=8")
    inner.makefile(
        ".py",
        **{
            "tests/integration/test_root_bins": """
                import subprocess
                import pytest
                from launchwright.kernel import LaunchwrightError

                def test_listed_binary():
                    subprocess.run(["true"], check=True)

                def test_unlisted_binary_names_the_key():
                    with pytest.raises(LaunchwrightError) as caught:
                        subprocess.run(["git", "status"])
                    assert caught.value.code == "testing.process"
                    assert caught.value.message == (
                        "Test started git, which testing.binaries of the project config does not "
                        'list. Add "git" to testing.binaries of the project config.'
                    )
            """
        },
    )
    inner.runpytest_subprocess().assert_outcomes(passed=2)


def test_allows_a_stub_binary_that_the_test_wrote_in_its_temp_folder(
    inner: pytest.Pytester,
) -> None:
    (inner.path / "module.toml").write_text('name = "demo"\n')
    inner.makefile(
        ".py",
        **{
            "tests/integration/test_stub": """
                import os
                import subprocess
                import pytest
                from launchwright.kernel import LaunchwrightError

                def test_stub_in_tmp_path(tmp_path):
                    stub = tmp_path / "docker"
                    stub.write_text("#!/bin/sh\\necho stub\\n")
                    stub.chmod(0o755)
                    done = subprocess.run([str(stub)], capture_output=True, text=True, check=True)
                    assert done.stdout == "stub\\n"

                def test_a_bare_name_stays_refused():
                    with pytest.raises(LaunchwrightError) as caught:
                        subprocess.run(["docker", "version"])
                    assert caught.value.code == "testing.process"
            """
        },
    )
    inner.runpytest_subprocess().assert_outcomes(passed=2)


def test_puts_the_shim_folder_first_on_path(inner: pytest.Pytester) -> None:
    inner.makefile(
        ".py",
        **{
            "tests/integration/test_shim": """
                import os
                import subprocess
                import sys

                def test_docker_shim():
                    script = "import subprocess; exit(subprocess.call(['docker', 'ps']))"
                    done = subprocess.run(
                        [sys.executable, "-c", script], capture_output=True, text=True
                    )
                    assert done.returncode == 127
                    assert "[testing] binaries" in done.stderr
            """
        },
    )
    inner.runpytest_subprocess().assert_outcomes(passed=1)


def test_keeps_the_worker_id_variables(
    inner: pytest.Pytester, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("LW_PROBE_TOKEN", "secret-value")
    monkeypatch.setenv("LW_TEST_DATABASE_URL", "postgresql://lw:lw@127.0.0.1:55432/lw_test")
    monkeypatch.setenv("DEVBOX_TOKENS", "4")
    inner.makefile(
        ".py",
        **{
            "tests/unit/test_env_a": f"""
                import os
                import tempfile

                def test_env(tmp_path):
                    allowed = {ALLOWED_ENV}
                    extra = {{k for k in os.environ if k not in allowed}}
                    extra = {{k for k in extra if not k.startswith("LW_TEST_")}}
                    assert extra == set()
                    assert "LW_PROBE_TOKEN" not in os.environ
                    assert os.environ["PYTEST_XDIST_WORKER"].startswith("gw")
                    assert os.environ["PYTEST_XDIST_WORKER_COUNT"] == "2"
                    assert os.environ["LW_TEST_DATABASE_URL"].endswith("/lw_test")
                    assert os.environ["DEVBOX_TOKENS"] == "4"
                    assert (os.environ["TZ"], os.environ["LANG"]) == ("UTC", "C.UTF-8")
                    assert tmp_path.is_relative_to(os.environ["TMPDIR"])
                    assert os.environ["HOME"].startswith(os.environ["TMPDIR"])
                    assert tempfile.gettempdir() == os.environ["TMPDIR"]
            """,
            "tests/unit/test_env_b": "def test_other():\n    assert True\n",
        },
    )
    inner.runpytest_subprocess("-n", "2").assert_outcomes(passed=2)


def test_sets_variables_for_one_test_with_the_env_fixture(inner: pytest.Pytester) -> None:
    inner.makefile(
        ".py",
        **{
            "tests/unit/test_envfix": """
                import os

                def test_sets(env):
                    env({"LW_DEMO": "1", "TZ": None})
                    assert os.environ["LW_DEMO"] == "1"
                    assert "TZ" not in os.environ

                def test_restored():
                    assert "LW_DEMO" not in os.environ
                    assert os.environ["TZ"] == "UTC"
            """
        },
    )
    inner.runpytest_subprocess().assert_outcomes(passed=2)


def test_refuses_a_write_outside_the_temp_folder(inner: pytest.Pytester) -> None:
    inner.makefile(
        ".py",
        **{
            "tests/unit/test_fs": """
                import pytest
                from launchwright.kernel import LaunchwrightError

                def test_write(request, tmp_path):
                    (tmp_path / "inside.txt").write_text("ok")
                    target = request.config.rootpath / "outside.txt"
                    with pytest.raises(LaunchwrightError) as caught:
                        target.write_text("no")
                    assert caught.value.code == "testing.fs"
                    assert "tmp_path" in caught.value.message
                    assert not target.exists()
            """
        },
    )
    inner.runpytest_subprocess().assert_outcomes(passed=1)


def test_allows_the_cleanup_of_a_temporary_directory(inner: pytest.Pytester) -> None:
    # shutil.rmtree removes each entry by a name relative to the descriptor of its folder.
    inner.makefile(
        ".py",
        **{
            "tests/unit/test_tmp": """
                import tempfile
                from pathlib import Path

                def test_cleanup():
                    with tempfile.TemporaryDirectory(prefix="lw-") as scratch:
                        (Path(scratch) / "input.bin").write_bytes(b"x")
                    assert not Path(scratch).exists()
            """
        },
    )
    inner.runpytest_subprocess().assert_outcomes(passed=1)


def test_fails_the_run_when_a_test_skips(inner: pytest.Pytester) -> None:
    inner.makefile(
        ".py",
        **{
            "tests/unit/test_skip": """
                import pytest

                def test_one():
                    pytest.skip("no service")
            """
        },
    )
    result = inner.runpytest_subprocess()
    result.assert_outcomes(failed=1)
    result.stdout.fnmatch_lines(["*testing.skip*no service*"])


def test_gives_the_fake_clock_and_the_seed_as_fixtures(inner: pytest.Pytester) -> None:
    inner.makefile(
        ".py",
        **{
            "tests/unit/test_fixtures": """
                from launchwright.testing import FakeClock, seeded_random

                def test_fixtures(clock, seed):
                    assert isinstance(clock, FakeClock)
                    assert seed == 1
                    assert seeded_random().random() == seeded_random(1).random()
            """
        },
    )
    inner.runpytest_subprocess().assert_outcomes(passed=1)


def test_refuses_a_read_of_the_host(inner: pytest.Pytester) -> None:
    inner.makefile(
        ".py",
        **{
            "tests/unit/test_host": """
                import os
                from pathlib import Path
                import pytest
                from launchwright.kernel import LaunchwrightError

                def test_proc():
                    with pytest.raises(LaunchwrightError) as caught:
                        Path("/proc/meminfo").read_text()
                    assert caught.value.code == "testing.host"
                    assert "Inject the value" in caught.value.message

                def test_cgroup():
                    with pytest.raises(LaunchwrightError):
                        open("/sys/fs/cgroup/cpu.max").close()

                def test_loadavg():
                    with pytest.raises(LaunchwrightError) as caught:
                        os.getloadavg()
                    assert caught.value.code == "testing.host"

                @pytest.mark.parametrize(
                    "read", ["cpu_count", "process_cpu_count", "sched_getaffinity"]
                )
                def test_cpu_count(read):
                    if not hasattr(os, read):
                        assert read == "process_cpu_count"
                        return
                    args = (0,) if read == "sched_getaffinity" else ()
                    with pytest.raises(LaunchwrightError) as caught:
                        getattr(os, read)(*args)
                    assert caught.value.code == "testing.host"

                def test_thread_pool_sizes_itself():
                    from concurrent.futures import ThreadPoolExecutor

                    with ThreadPoolExecutor() as pool:
                        assert pool.submit(lambda: 2).result() == 2
            """
        },
    )
    inner.runpytest_subprocess().assert_outcomes(passed=7)


SOURCE_READER = """
    import sys
    from pathlib import Path
    import pytest
    from launchwright.kernel import LaunchwrightError

    SOURCE = Path(__file__).parents[2] / "lib" / "src" / "demo_lib.py"

    def test_import():
        sys.path.insert(0, str(SOURCE.parent))
        import demo_lib
        assert demo_lib.VALUE == 7

    def test_read():
        {read}
"""


def test_refuses_a_test_read_of_a_source_file_but_allows_its_import(
    inner: pytest.Pytester,
) -> None:
    (inner.path / "lib" / "src").mkdir(parents=True)
    (inner.path / "lib" / "src" / "demo_lib.py").write_text("VALUE = 7\n")
    refused = (
        "with pytest.raises(LaunchwrightError) as caught:\n"
        "            SOURCE.read_text()\n"
        '        assert caught.value.code == "testing.fs"\n'
        '        assert "tests/guards/" in caught.value.message'
    )
    inner.makefile(
        ".py",
        **{
            "tests/unit/test_src": SOURCE_READER.format(read=refused),
            "tests/guards/test_src_shape": SOURCE_READER.format(
                read='assert "VALUE" in SOURCE.read_text()'
            ),
        },
    )
    inner.runpytest_subprocess().assert_outcomes(passed=4)


LIVE_TEST = """
    import socket
    import pytest
    from launchwright.kernel import LaunchwrightError
    from launchwright.testing import live

    @live("stripe")
    def test_hosts():
        socket.getaddrinfo("192.0.2.10", 443)
        with pytest.raises(LaunchwrightError) as caught:
            socket.getaddrinfo("198.51.100.7", 443)
        assert caught.value.code == "testing.network"
        assert "[testing.live] stripe" in caught.value.message
"""


def test_lets_a_live_test_reach_only_its_listed_hosts(inner: pytest.Pytester) -> None:
    (inner.path / "module.toml").write_text(
        'name = "demo"\n\n[testing.live]\nstripe = ["192.0.2.10"]\n'
    )
    inner.makefile(".py", **{"tests/live/test_stripe": LIVE_TEST})
    inner.runpytest_subprocess("--live", "stripe").assert_outcomes(passed=1)


def test_takes_the_live_hosts_from_the_recorded_files(inner: pytest.Pytester) -> None:
    (inner.path / "module.toml").write_text('name = "demo"\n')
    recorded = inner.path / "fixtures" / "http" / "stripe"
    recorded.mkdir(parents=True)
    exchange = {
        "request": {"method": "GET", "url": "https://192.0.2.10/v1/charges", "headers": {}},
        "response": {"status": 200, "headers": {}},
    }
    recording = {"format": 1, "driver": "stripe", "recorded": "2026-11-11", "exchanges": [exchange]}
    (recorded / "charge.json").write_text(json.dumps(recording))
    inner.makefile(".py", **{"tests/live/test_stripe": LIVE_TEST})
    inner.runpytest_subprocess("--live", "stripe").assert_outcomes(passed=1)


def test_refuses_every_host_of_a_live_test_with_no_host_list(inner: pytest.Pytester) -> None:
    (inner.path / "module.toml").write_text('name = "demo"\n')
    inner.makefile(
        ".py",
        **{
            "tests/live/test_closed": """
                import socket
                import pytest
                from launchwright.kernel import LaunchwrightError
                from launchwright.testing import live

                @live("stripe")
                def test_closed():
                    with pytest.raises(LaunchwrightError) as caught:
                        socket.getaddrinfo("192.0.2.10", 443)
                    assert "[testing.live] stripe" in caught.value.message
            """
        },
    )
    inner.runpytest_subprocess("--live", "stripe").assert_outcomes(passed=1)
