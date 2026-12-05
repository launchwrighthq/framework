"""The isolation guards of a test in a tier folder.

``install`` wraps the socket functions, ``psycopg`` and adds one audit hook, once per process.
The checks act only while ``guarded`` holds a state: during a test of a tier folder.
"""

from __future__ import annotations

import functools
import hashlib
import ipaddress
import json
import os
import re
import socket
import sys
import sysconfig
import tempfile
import time
import tomllib
from collections.abc import Callable, Iterator, Mapping
from contextlib import contextmanager
from dataclasses import dataclass
from importlib.util import find_spec
from pathlib import Path
from types import FrameType
from typing import Any
from urllib.parse import urlsplit

from launchwright.kernel import LaunchwrightError
from launchwright.testing.services.shell_script import script_commands

TIERS = ("unit", "contract", "integration", "guards", "e2e", "live")
KEPT_ENV = (
    "CI",
    "DEVBOX_TOKENS",
    "VITEST_POOL_ID",
    "VITEST_WORKER_ID",
    "PYTEST_XDIST_WORKER",
    "PYTEST_XDIST_WORKER_COUNT",
)
SHIMS = ("claude", "codex", "sudo", "systemctl", "docker", "ssh", "npm", "gh", "devbox")
SERVICE_URLS = {
    "LW_TEST_DATABASE_URL": 5432,
    "LW_TEST_REDIS_URL": 6379,
    "LW_TEST_RABBITMQ_URL": 5672,
    "LW_TEST_RABBITMQ_API_URL": 15672,
    "LW_TEST_S3_URL": 9000,
    "LW_TEST_S3_ENDPOINT": 9000,
}
ALWAYS_ALLOWED = ("node",)
WRITE_FLAGS = os.O_WRONLY | os.O_RDWR | os.O_APPEND | os.O_CREAT | os.O_TRUNC
HOST_PATHS = ("/proc", "/sys/fs/cgroup")
STDLIB = sysconfig.get_paths()["stdlib"]


@dataclass(frozen=True)
class GuardState:
    """What one test may do: its tier, its temp root and the binaries its module lists."""

    tier: str
    root: str
    binaries: frozenset[str]
    manifest: Path | None
    service_ports: frozenset[int]
    provider: str | None
    live_hosts: frozenset[str]


_state: GuardState | None = None
_resolved: set[str] = set()
_paused = False
_installed = False
_current_test: Path | None = None


def tier_of(path: Path, rootdir: Path) -> str | None:
    """The tier from the folder after the first ``tests`` segment, or ``None``."""
    parts = path.relative_to(rootdir).parts if path.is_relative_to(rootdir) else path.parts
    if "tests" not in parts:
        return None
    index = parts.index("tests")
    if index + 2 < len(parts) and parts[index + 1] in TIERS:
        return parts[index + 1]
    return None


def find_manifest(test_file: Path) -> Path | None:
    """The ``module.toml`` of the module that holds ``test_file``."""
    for folder in test_file.parents:
        candidate = folder / "module.toml"
        if candidate.is_file():
            return candidate
    return None


@functools.cache
def listed_binaries(manifest: Path | None) -> frozenset[str]:
    """The binary names of ``[testing] binaries``, without the version range."""
    if manifest is None:
        return frozenset()
    try:
        entries = tomllib.loads(manifest.read_text()).get("testing", {}).get("binaries", [])
    except (OSError, tomllib.TOMLDecodeError) as error:
        raise LaunchwrightError(
            "testing.process", f"cannot read [testing] binaries in {manifest}: {error}"
        ) from error
    return frozenset(_binary_name(entry) for entry in entries)


def _binary_name(entry: str) -> str:
    return re.split(r"[<>=!~\s]", entry.strip(), maxsplit=1)[0]


def config_binaries(environ: Mapping[str, str]) -> frozenset[str]:
    """The binary names of ``testing.binaries``: the binaries of a test root without
    ``module.toml``. ``lw test`` passes them in ``LW_TEST_BINARIES``, separated by commas."""
    entries = environ.get("LW_TEST_BINARIES", "").split(",")
    return frozenset(_binary_name(entry) for entry in entries if entry.strip())


def live_hosts(manifest: Path | None, provider: str) -> frozenset[str]:
    """The hosts a live test of ``provider`` may reach.

    They come from ``[testing.live] <provider>`` of ``module.toml``, else from the URLs of the
    recorded files under ``fixtures/http/<provider>/``. With neither, the set is empty.
    """
    if manifest is None:
        return frozenset()
    try:
        listed = tomllib.loads(manifest.read_text()).get("testing", {}).get("live", {})
        if provider in listed:
            return frozenset(str(host) for host in listed[provider])
        hosts = set()
        for file in sorted((manifest.parent / "fixtures" / "http" / provider).glob("*.json")):
            for exchange in json.loads(file.read_text()).get("exchanges", []):
                hosts.add(urlsplit(exchange["request"]["url"]).hostname or "")
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as error:
        raise LaunchwrightError(
            "testing.network", f"cannot read the live hosts of {provider} for {manifest}: {error}"
        ) from error
    return frozenset(hosts - {""})


def service_ports(environ: Mapping[str, str]) -> frozenset[int]:
    """The ports of the test services that ``lw test`` names in the environment."""
    ports = set()
    for name, default in SERVICE_URLS.items():
        if url := environ.get(name):
            ports.add(urlsplit(url).port or default)
    return frozenset(ports)


def current_test() -> Path | None:
    return _current_test


def fixture_path(path: Path) -> Path:
    """Resolve a relative fixture path from the module root of the running test, else the cwd."""
    if path.is_absolute() or _current_test is None:
        return path.absolute()
    manifest = find_manifest(_current_test)
    return (manifest.parent if manifest else Path.cwd()) / path


@contextmanager
def running(test_file: Path) -> Iterator[None]:
    global _current_test
    _current_test = test_file
    try:
        yield
    finally:
        _current_test = None


@contextmanager
def paused() -> Iterator[None]:
    """Turn the checks off for framework code that writes on purpose, such as a golden update."""
    global _paused
    before, _paused = _paused, True
    try:
        yield
    finally:
        _paused = before


def _active() -> GuardState | None:
    return None if _paused else _state


def _is_loopback(host: str | None) -> bool:
    if not host or host == "localhost" or host.endswith(".localhost"):
        return True
    try:
        address = ipaddress.ip_address(host.strip("[]").split("%")[0])
    except ValueError:
        return False
    return address.is_loopback or address.is_unspecified


def check_address(host: str | None, port: object) -> None:
    """Refuse a connection that leaves the machine, and a test service port in unit and contract."""
    state = _active()
    if state is None:
        return
    where = f"{host}:{port}"
    if state.tier == "live":
        if _is_loopback(host) or host in state.live_hosts or host in _resolved:
            return
        manifest = state.manifest or "the module.toml of the module"
        raise LaunchwrightError(
            "testing.network",
            f"Test tried to reach {where}, which live({state.provider!r}) does not allow. "
            f"List the host under [testing.live] {state.provider} = [...] in {manifest}.",
        )
    if not _is_loopback(host):
        raise LaunchwrightError(
            "testing.network",
            f"Test tried to reach {where}. "
            "Inject recorded_http(...) or move the test to tests/live/.",
        )
    if state.tier in ("unit", "contract") and isinstance(port, int) and port in state.service_ports:
        raise LaunchwrightError(
            "testing.network",
            f"Test tried to reach {where}, a test service port. "
            "Move the test to tests/integration/.",
        )


def _port(value: object) -> object:
    return int(value) if isinstance(value, str) and value.isdigit() else value


_real_connect = socket.socket.connect
_real_connect_ex = socket.socket.connect_ex
_real_create_connection = socket.create_connection
_real_getaddrinfo = socket.getaddrinfo


def _check_socket(sock: socket.socket, address: Any) -> None:
    if sock.family in (socket.AF_INET, socket.AF_INET6) and isinstance(address, tuple):
        check_address(str(address[0]), _port(address[1]))


def _connect(self: socket.socket, address: Any) -> None:
    _check_socket(self, address)
    _real_connect(self, address)


def _connect_ex(self: socket.socket, address: Any) -> int:
    _check_socket(self, address)
    return _real_connect_ex(self, address)


def _create_connection(address: tuple[str, int], *args: Any, **kwargs: Any) -> socket.socket:
    check_address(address[0], _port(address[1]))
    return _real_create_connection(address, *args, **kwargs)


def _getaddrinfo(host: Any, port: Any, *args: Any, **kwargs: Any) -> Any:
    name = host.decode() if isinstance(host, bytes) else host
    check_address(name, _port(port))
    found = _real_getaddrinfo(host, port, *args, **kwargs)
    state = _active()
    if state is not None and state.tier == "live":
        _resolved.update(str(entry[4][0]) for entry in found)
    return found


def _check_conninfo(conninfo: str, kwargs: dict[str, Any]) -> None:
    """Check the hosts of a libpq connection string. libpq resolves and connects in C."""
    if _active() is None:
        return
    from psycopg.conninfo import conninfo_to_dict

    params = conninfo_to_dict(conninfo, **kwargs)
    hosts = str(params.get("hostaddr") or params.get("host") or "").split(",")
    ports = str(params.get("port") or "5432").split(",")
    for index, host in enumerate(hosts):
        if host and not host.startswith(("/", "@")):
            check_address(host, _port(ports[min(index, len(ports) - 1)]))


def _wrap_psycopg() -> None:
    if find_spec("psycopg") is None:
        return
    import psycopg

    sync_connect = vars(psycopg.Connection)["connect"].__func__
    async_connect = vars(psycopg.AsyncConnection)["connect"].__func__

    def connect(cls: Any, /, conninfo: str = "", **kwargs: Any) -> Any:
        _check_conninfo(conninfo, kwargs)
        return sync_connect(cls, conninfo, **kwargs)

    async def connect_async(cls: Any, /, conninfo: str = "", **kwargs: Any) -> Any:
        _check_conninfo(conninfo, kwargs)
        return await async_connect(cls, conninfo, **kwargs)

    psycopg.Connection.connect = classmethod(connect)  # type: ignore[assignment, method-assign]
    psycopg.AsyncConnection.connect = classmethod(connect_async)  # type: ignore[assignment, method-assign]
    psycopg.connect = psycopg.Connection.connect


SHELLS = frozenset(("sh", "bash", "dash", "zsh", "ksh"))


def _shell_script(argv: Any) -> str | None:
    """The script of ``<shell> -c <script>``, else ``None``.

    ``shell=True`` makes the call run ``/bin/sh -c``, so the shell alone names no binary.
    """
    if isinstance(argv, str | bytes) or argv is None:
        return None
    words = [os.fsdecode(w) for w in argv]
    if len(words) < 3 or os.path.basename(words[0]) not in SHELLS or words[1] != "-c":
        return None
    return words[2]


def _call(event: str, args: tuple[Any, ...]) -> tuple[str, Any]:
    """The executable and the argument list of a process event, as the call names them."""
    if event == "subprocess.Popen":
        executable, argv = args[0], args[1]
        if executable is None:
            executable = argv.split()[0] if isinstance(argv, str | bytes) else next(iter(argv), "")
        return os.fsdecode(executable), argv
    if event == "os.system":
        return "sh", ["sh", "-c", os.fsdecode(args[0] or "")]
    if event == "os.spawn":
        return os.fsdecode(args[1]), args[2]
    if event in ("os.exec", "os.posix_spawn"):
        return os.fsdecode(args[0]), args[1]
    return "", None


def _check_process(state: GuardState, event: str, args: tuple[Any, ...]) -> None:
    executable, argv = _call(event, args)
    script = _shell_script(argv)
    programs = [executable] if script is None else script_commands(script)
    if state.tier in ("unit", "contract"):
        shown = os.path.basename(next(iter(programs), executable)) or event
        raise LaunchwrightError(
            "testing.process",
            f"Test started {shown} in the {state.tier} tier. Use a fake driver, or move the test "
            f"to tests/integration/ and list {shown} in module.toml [testing] binaries.",
        )
    if state.tier != "integration":
        return
    for program in programs:
        _check_binary(state, program, script)


def _check_binary(state: GuardState, path: str, script: str | None) -> None:
    name = os.path.basename(path)
    if "$" in path or "`" in path:
        raise LaunchwrightError(
            "testing.process",
            f"Test started the shell script {script!r}, whose command {path} names no binary "
            "that the guard can check. Write the binary name in the script.",
        )
    if not name or name in state.binaries or name in ALWAYS_ALLOWED or name.startswith("python"):
        return
    # A stub that the test wrote in its temp folder is no host binary.
    full = os.path.realpath(path)
    if os.path.isabs(path) and full.startswith(state.root + os.sep):
        return
    if state.manifest is None:
        raise LaunchwrightError(
            "testing.process",
            f"Test started {name}, which testing.binaries of the project config does not list. "
            f'Add "{name}" to testing.binaries of the project config.',
        )
    raise LaunchwrightError(
        "testing.process",
        f"Test started {name}, which module.toml [testing] binaries does not list. "
        f'Add "{name}" to binaries in {state.manifest}.',
    )


def _at(path: Any, dir_fd: Any) -> Any:
    """The path of a call with ``dir_fd``, as ``shutil.rmtree`` makes them: the folder of the
    descriptor joined with the relative name."""
    if not isinstance(dir_fd, int) or dir_fd < 0 or isinstance(path, int):
        return path
    if os.path.isabs(os.fsdecode(path)):
        return path
    return os.path.join(os.readlink(f"/proc/self/fd/{dir_fd}"), os.fsdecode(path))


def _written(event: str, args: tuple[Any, ...]) -> list[Any]:
    """The paths that an audit event writes, or an empty list."""
    if event == "open":
        path, mode, flags = args
        if isinstance(path, int):
            return []
        writes = (isinstance(mode, str) and any(c in mode for c in "wax+")) or (
            isinstance(flags, int) and flags & WRITE_FLAGS
        )
        return [path] if writes else []
    if event == "os.mkdir":
        return [_at(args[0], args[2])]
    if event in ("os.remove", "os.rmdir", "shutil.rmtree"):
        return [_at(args[0], args[1])]
    if event == "os.truncate":
        return [args[0]]
    if event == "os.rename":
        return [_at(args[0], args[2]), _at(args[1], args[3])]
    if event == "os.symlink":
        return [_at(args[1], args[2])]
    if event == "os.link":
        return [_at(args[1], args[3])]
    return []


def _check_write(state: GuardState, path: Any) -> None:
    text = os.fsdecode(path)
    full = os.path.realpath(text)
    if full == state.root or full.startswith(state.root + os.sep) or full.startswith("/dev/"):
        return
    if "__pycache__" in Path(full).parts:
        return
    raise LaunchwrightError(
        "testing.fs", f"Test wrote {text} outside its temp folder. Write under tmp_path."
    )


def _host_refused(path: str) -> LaunchwrightError:
    return LaunchwrightError(
        "testing.host",
        f"Test read {path}, a value of the host. Inject the value (CPU count, load, memory "
        "limit) into the code under test. A test that checks files of the repo belongs in "
        "tests/guards/.",
    )


def _opened_by_test_code() -> bool:
    """Whether the first frame outside the standard library is in a test file.

    An open that passes through the import system is an import, never a read by the test.
    """
    frame: FrameType | None = sys._getframe(1)
    while frame is not None:
        name = frame.f_code.co_filename
        if name == __file__:
            frame = frame.f_back
            continue
        if name.startswith("<frozen importlib") or f"{os.sep}importlib{os.sep}" in name:
            return False
        stdlib = name.startswith("<frozen") or (
            name.startswith(STDLIB) and "site-packages" not in name
        )
        if not stdlib:
            return "tests" in Path(name).parts
        frame = frame.f_back
    return False


def _check_read(state: GuardState, path: Any) -> None:
    text = os.fsdecode(path)
    plain = os.path.abspath(text)
    if any(plain == p or plain.startswith(p + os.sep) for p in HOST_PATHS):
        raise _host_refused(text)
    if state.tier == "guards" or "src" not in Path(plain).parts:
        return
    full = os.path.realpath(plain)
    if full.startswith(state.root + os.sep) or not _opened_by_test_code():
        return
    raise LaunchwrightError(
        "testing.fs",
        f"Test read {text}, a source file. Test the behaviour through the code, or move a "
        "check of source text to tests/guards/.",
    )


PROCESS_EVENTS = frozenset(
    ("subprocess.Popen", "os.system", "os.exec", "os.posix_spawn", "os.spawn")
)
FORK_EVENTS = frozenset(("os.fork", "os.forkpty"))


def _audit(event: str, args: tuple[Any, ...]) -> None:
    state = _active()
    if state is None:
        return
    if event in PROCESS_EVENTS or (event in FORK_EVENTS and state.tier in ("unit", "contract")):
        _check_process(state, event, args)
        return
    if event == "open" and not isinstance(args[0], int):
        _check_read(state, args[0])
    if state.tier in ("unit", "contract"):
        for path in _written(event, args):
            _check_write(state, path)


_real_getloadavg = os.getloadavg


def _getloadavg() -> tuple[float, float, float]:
    if _active() is not None:
        raise _host_refused("the load average")
    return _real_getloadavg()


def _wrap_multiprocessing() -> None:
    """Check each ``multiprocessing`` start. The ``spawn`` and ``forkserver`` methods start a child
    through ``_posixsubprocess.fork_exec``, which raises no audit event."""
    from multiprocessing.process import BaseProcess

    start = BaseProcess.start

    def checked_start(self: BaseProcess) -> None:
        state = _active()
        if state is not None and state.tier in ("unit", "contract"):
            raise LaunchwrightError(
                "testing.process",
                f"Test started a multiprocessing child in the {state.tier} tier. Call the target "
                "in the test process, or move the test to tests/integration/.",
            )
        start(self)

    BaseProcess.start = checked_start  # type: ignore[method-assign]


def _called_by_test_code() -> bool:
    """Whether the caller of the guarded function is a test file.

    ``ThreadPoolExecutor()`` and other standard library code read the CPU count for their own
    size, so only a direct call from test code is refused.
    """
    name = sys._getframe(2).f_code.co_filename
    return "tests" in Path(name).parts and "site-packages" not in name


def _cpu_reader(name: str) -> Callable[..., Any]:
    real = getattr(os, name)

    def read(*args: Any) -> Any:
        if _active() is not None and _called_by_test_code():
            raise _host_refused(f"os.{name}()")
        return real(*args)

    return read


CPU_READERS = tuple(
    n for n in ("cpu_count", "process_cpu_count", "sched_getaffinity") if hasattr(os, n)
)


def install() -> None:
    """Wrap the network functions and add the audit hook. Runs once per process."""
    global _installed
    if _installed:
        return
    socket.socket.connect = _connect  # type: ignore[assignment, method-assign]
    socket.socket.connect_ex = _connect_ex  # type: ignore[assignment, method-assign]
    socket.create_connection = _create_connection  # type: ignore[assignment]
    socket.getaddrinfo = _getaddrinfo
    os.getloadavg = _getloadavg
    for name in CPU_READERS:
        setattr(os, name, _cpu_reader(name))
    _wrap_multiprocessing()
    _wrap_psycopg()
    sys.addaudithook(_audit)
    _installed = True


def shim_folder(root: Path, listed: frozenset[str]) -> Path:
    """A folder of scripts that exit 127 for each shimmed binary that the module does not list."""
    names = sorted(set(SHIMS) - listed)
    folder = root / "shims" / hashlib.sha256(" ".join(names).encode()).hexdigest()[:12]
    if folder.is_dir():
        return folder
    folder.mkdir(parents=True)
    for name in names:
        script = folder / name
        script.write_text(
            "#!/bin/sh\n"
            f'echo "lw test: {name} does not run in tests. List {name} in module.toml'
            ' [testing] binaries when an integration test needs it." >&2\n'
            "exit 127\n"
        )
        script.chmod(0o755)
    return folder


def passed_names(environ: Mapping[str, str]) -> frozenset[str]:
    """The names of ``testing.passEnv``. ``lw test`` passes them in ``LW_TEST_PASS_ENV``, separated
    by commas."""
    return frozenset(n.strip() for n in environ.get("LW_TEST_PASS_ENV", "").split(",") if n.strip())


def guarded_env(environ: Mapping[str, str], root: Path, shims: Path) -> dict[str, str]:
    """The environment of a guarded test, with the names of ``testing.passEnv``."""
    kept = passed_names(environ)
    env = {
        k: v
        for k, v in environ.items()
        if k in KEPT_ENV or k in kept or k.startswith("LW_TEST_")
    }
    env["PATH"] = f"{shims}{os.pathsep}{environ.get('PATH', os.defpath)}"
    env["HOME"] = str(root / "home")
    env["TMPDIR"] = str(root)
    env["TZ"] = "UTC"
    env["LANG"] = "C.UTF-8"
    return env


def _replace_env(values: Mapping[str, str]) -> None:
    os.environ.clear()
    os.environ.update(values)
    tempfile.tempdir = None
    time.tzset()


@contextmanager
def guarded(tier: str, root: Path, test_file: Path, provider: str | None) -> Iterator[None]:
    """Run one test in ``tier`` with the replaced environment and the checks on.

    ``provider`` is the ``live`` provider of a test in the live tier.
    """
    global _state
    manifest = find_manifest(test_file)
    # A module list stays exact; testing.binaries holds the binaries of a root without module.toml.
    listed = listed_binaries(manifest) if manifest else config_binaries(os.environ)
    hosts = live_hosts(manifest, provider) if provider else frozenset()
    saved = dict(os.environ)
    (root / "home").mkdir(exist_ok=True)
    _replace_env(guarded_env(saved, root, shim_folder(root, listed)))
    _state = GuardState(
        tier, os.path.realpath(root), listed, manifest, service_ports(saved), provider, hosts
    )
    try:
        yield
    finally:
        _state = None
        _resolved.clear()
        _replace_env(saved)
