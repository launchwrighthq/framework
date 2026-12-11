"""The host side of the host join: a user-space ``tailscaled`` and its HTTP proxy.

The fleet gives a host one join key. The agent starts ``tailscaled`` with no TUN device and with
its state in memory, runs ``tailscale up`` with the key, and sends each broker call through the
HTTP proxy of the daemon. At stop it logs the node out and ends the daemon. A host that dies
leaves an ephemeral node, which the network removes by itself.

The key is a secret. ``tailscale up`` reads it from a 0600 file (``--auth-key=file:<path>``), so
no process list shows it, and the file goes when ``up`` ends. No log line and no error holds it:
the text of a failed command passes ``redact`` first, and an error never chains a ``subprocess``
error.
"""

from __future__ import annotations

import asyncio
import logging
import os
import shutil
import socket
import subprocess
import tempfile
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import Any

from launchwright.kernel import Clock, LaunchwrightError, SystemClock
from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

from ...fleet.drivers.host_join.contract import JOIN_FAILED

log = logging.getLogger("launchwright.gpu.agent")

REDACTED = "<redacted>"
#: The pause between two looks for the socket of the daemon.
POLL_SECONDS = 0.1
#: The file of the join key in the folder of the join, which only the agent user can open.
KEY_FILE = "auth-key"


class JoinTools(BaseModel):
    """Table ``join`` of the agent config: the two binaries, each a name on ``PATH`` or a path,
    the time limit of the daemon start and of one ``tailscale`` call, and the longest wait for
    the daemon to end after its stop signal."""

    model_config = ConfigDict(extra="forbid", alias_generator=to_camel, populate_by_name=True)

    tailscale: str = Field(default="tailscale", min_length=1)
    tailscaled: str = Field(default="tailscaled", min_length=1)
    timeout_seconds: float = Field(default=60.0, gt=0)
    daemon_stop_seconds: float = Field(default=10.0, gt=0)


def daemon_argv(binary: str, socket_path: Path, port: int) -> list[str]:
    return [
        binary,
        "--tun=userspace-networking",
        "--state=mem:",
        f"--socket={socket_path}",
        f"--outbound-http-proxy-listen=127.0.0.1:{port}",
    ]


def up_argv(
    binary: str, socket_path: Path, key_file: Path, server: str, hostname: str
) -> list[str]:
    return [
        binary,
        f"--socket={socket_path}",
        "up",
        f"--auth-key=file:{key_file}",
        f"--login-server={server}",
        f"--hostname={hostname}",
    ]


def logout_argv(binary: str, socket_path: Path) -> list[str]:
    return [binary, f"--socket={socket_path}", "logout"]


def write_key_file(path: Path, key: str) -> None:
    """Write ``key`` to a new file that only the owner can read (mode 0600)."""
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as out:
        out.write(key)


def redact(text: str, secret: str) -> str:
    """``text`` on one line, without ``secret``."""
    return " ".join(text.replace(secret, REDACTED).split())


def free_port() -> int:
    """A loopback port that is free now."""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        probe.bind(("127.0.0.1", 0))
        port: int = probe.getsockname()[1]
        return port


def join_failed(message: str, **context: Any) -> LaunchwrightError:
    return LaunchwrightError(JOIN_FAILED, message, context=dict(context))


class TailnetJoin:
    """One join of this host. ``start`` gives the URL of the HTTP proxy. ``env`` is the env of
    both binaries, and it holds no key."""

    def __init__(
        self,
        key: str,
        server: str,
        hostname: str,
        tools: JoinTools,
        *,
        env: Mapping[str, str],
        clock: Clock | None = None,
        port: Callable[[], int] = free_port,
    ) -> None:
        self._key = key
        self.server = server
        self.hostname = hostname
        self.tools = tools
        self.env = dict(env)
        self.clock: Clock = clock or SystemClock()
        self.port = port
        self.daemon: subprocess.Popen[bytes] | None = None
        self.folder: Path | None = None
        self.joined = False

    @property
    def socket_path(self) -> Path:
        if self.folder is None:
            raise join_failed("the host join did not start", node=self.hostname)
        return self.folder / "tailscaled.sock"

    async def start(self) -> str:
        """Start the daemon and join. Raise ``gpu.join.failed``; nothing runs after a failure."""
        self.folder = Path(tempfile.mkdtemp(prefix="lw-join-"))
        port = self.port()
        argv = daemon_argv(self.tools.tailscaled, self.socket_path, port)
        try:
            self.daemon = subprocess.Popen(
                argv,
                env=self.env,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
        except OSError as error:
            await self.stop()
            raise join_failed(
                f"cannot start {self.tools.tailscaled}; the host image needs the tailscaled "
                "binary",
                binary=self.tools.tailscaled,
            ) from error
        try:
            await self._wait_for_daemon()
            await asyncio.to_thread(self._up)
        except BaseException:
            await self.stop()
            raise
        self.joined = True
        log.info(
            "the host joined the network of the broker",
            extra={"node": self.hostname, "server": self.server, "port": port},
        )
        return f"http://127.0.0.1:{port}"

    async def _wait_for_daemon(self) -> None:
        """Wait for the socket of the daemon. A ``tailscale`` call before it finds no daemon."""
        daemon, limit = self.daemon, self.tools.timeout_seconds
        started = self.clock.timestamp()
        while daemon is not None and not self.socket_path.exists():
            code = daemon.poll()
            if code is not None:
                raise join_failed(
                    f"{self.tools.tailscaled} ended with code {code} before the join", code=code
                )
            if self.clock.timestamp() - started > limit:
                raise join_failed(
                    f"{self.tools.tailscaled} opened no socket in {limit:g} seconds",
                    timeout_seconds=limit,
                )
            await self.clock.sleep(POLL_SECONDS)

    def _run(self, argv: list[str], what: str) -> None:
        """Run one ``tailscale`` call. The errors of ``subprocess`` hold the argv with the key,
        so the raised error names the fault itself and chains none of them."""
        try:
            done = subprocess.run(
                argv,
                env=self.env,
                stdin=subprocess.DEVNULL,
                capture_output=True,
                text=True,
                timeout=self.tools.timeout_seconds,
                check=False,
            )
        except subprocess.TimeoutExpired:
            fault = f"did not end in {self.tools.timeout_seconds:g} seconds"
        except OSError as error:
            fault = f"did not start ({error.strerror or 'no such binary'})"
        else:
            if done.returncode == 0:
                return
            lines = (done.stderr or done.stdout).strip().splitlines()
            said = redact(lines[-1], self._key)[:300] if lines else ""
            fault = f"ended with code {done.returncode}" + (f": {said}" if said else "")
        raise join_failed(f"{what} {fault}", binary=self.tools.tailscale, node=self.hostname)

    def _up(self) -> None:
        key_file = self.socket_path.parent / KEY_FILE
        argv = up_argv(self.tools.tailscale, self.socket_path, key_file, self.server, self.hostname)
        try:
            write_key_file(key_file, self._key)
            self._run(argv, f"the join of this host ({self.tools.tailscale} up)")
        finally:
            key_file.unlink(missing_ok=True)

    async def stop(self) -> None:
        """Log the node out, end the daemon and delete the socket folder. Safe to call twice."""
        daemon, self.daemon = self.daemon, None
        if daemon is not None:
            if self.joined:
                await self._logout()
            daemon.terminate()
            try:
                await asyncio.to_thread(daemon.wait, self.tools.daemon_stop_seconds)
            except subprocess.TimeoutExpired:
                daemon.kill()
                await asyncio.to_thread(daemon.wait)
        self.joined = False
        if self.folder is not None:
            shutil.rmtree(self.folder, ignore_errors=True)
            self.folder = None

    async def _logout(self) -> None:
        argv = logout_argv(self.tools.tailscale, self.socket_path)
        try:
            await asyncio.to_thread(self._run, argv, "the logout of this host")
        except LaunchwrightError as error:
            # The node is ephemeral: the network removes it when the daemon is gone.
            log.warning(
                "the logout failed; the node expires by itself",
                extra={"node": self.hostname, "reason": error.message},
            )
