"""The console scripts of a GPU host: ``lw-gpu-agent`` and ``lw-gpu-watchdog``.

    lw-gpu-agent [--config FILE] [--once]       register, then beat and run the replicas
    lw-gpu-watchdog [--config FILE] [--once]    end this machine when the broker stays silent

Both read the agent config: ``--config``, else ``LW_AGENT_CONFIG``, else
``<LW_RELEASE_ROOT or /opt/lw>/current/gpu-agent.toml``. A ``.json`` file is read as JSON, any
other file as TOML. The keys are those of ``AgentSettings`` (``families``, ``services``,
``beatSeconds``, ``drainSeconds``, ``stateDir``, ``releaseRoot``, ``updateCommand``,
``watchdog``, ``join``).

The agent takes ``LW_BROKER_URL`` and ``LW_BROKER_TOKEN`` from the env, the only project values
that an untrusted host gets. The replicas inherit the env of the agent, so they reach the broker
with the same token.

The watchdog destroys its own machine with the credential that the platform gives the machine:
RunPod sets ``RUNPOD_POD_ID`` and a pod-scoped ``RUNPOD_API_KEY``; vast sets ``CONTAINER_ID`` and
a per-instance ``CONTAINER_API_KEY``. ``LW_GPU_PROVIDER`` (``runpod`` or ``vast``) and
``LW_MACHINE_ID`` override the detection. It reads the beat file of the agent in ``stateDir``.

Exit code 0 means a clean stop (the agent drained, or the watchdog was stopped), 1 means a
failure, 2 means bad input. The watchdog exits 3 after it destroyed the machine.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import logging
import os
import subprocess
import sys
import threading
import time
import tomllib
from collections.abc import Callable, Mapping, Sequence
from functools import partial
from pathlib import Path
from typing import Any, TextIO

import httpx
from launchwright.kernel import LaunchwrightError
from pydantic import ValidationError

from ..agent.services.agent import UPDATE_TIMEOUT, AgentSettings, HostAgent
from ..agent.services.client import BROKER_PROXY, HttpBrokerClient
from ..agent.services.join import TailnetJoin, free_port
from ..agent.services.orphans import LinuxProcessTable, OrphanReaper, ProcessTable
from ..agent.services.process import ProcessSpawner, SubprocessSpawner
from ..agent.services.vram import VramReader, VramReading, run_tool
from ..fleet.drivers.gpu_provider.contract import SELF_DESTROY, GpuProvider, HostKeys
from ..fleet.drivers.host_join.contract import node_name
from ..fleet.services.env import BROKER_TOKEN, HOST_ID, JOIN_KEY, JOIN_SERVER
from ..fleet.services.manager import GpuFleetManager
from ..watchdog.services.watchdog import BeatFile, HostWatchdog
from .signals import stop_on_signals

log = logging.getLogger("launchwright.gpu.host")

DEFAULT_RELEASE_ROOT = "/opt/lw"
CONFIG_NAME = "gpu-agent.toml"
DESTROYED_EXIT = 3
#: The env key that names the code to take for ``updateCommand``.
TARGET_CODE = "LW_TARGET_CODE"


class CommandUpdate:
    """Starts ``updateCommand`` with ``LW_TARGET_CODE`` and does not wait for it.

    One run at a time: a call while the last run is alive starts nothing. A run past ``timeout``
    seconds is killed, so a stuck update does not block the next one.
    """

    def __init__(
        self, command: Sequence[str], env: Mapping[str, str], timeout: float = UPDATE_TIMEOUT
    ) -> None:
        self.command = list(command)
        self.env = dict(env)
        self.timeout = timeout
        self.process: subprocess.Popen[bytes] | None = None

    def __call__(self, code: str) -> None:
        if self.process is not None and self.process.poll() is None:
            log.info("an update runs; the code waits", extra={"code": code})
            return
        try:
            self.process = subprocess.Popen(self.command, env={**self.env, TARGET_CODE: code})
        except OSError as error:
            raise LaunchwrightError(
                "gpu.host.update",
                f"cannot start the update command {self.command[0]}",
                context={"command": self.command[0]},
            ) from error
        # A timer, not a wait: the agent loop does not block on the update.
        watchdog = threading.Timer(self.timeout, self._expire, args=(self.process, code))
        watchdog.daemon = True
        watchdog.start()

    @staticmethod
    def _expire(process: subprocess.Popen[bytes], code: str) -> None:
        if process.poll() is None:
            log.warning("the update ran past its timeout and was killed", extra={"code": code})
            process.kill()


def vram_reader(settings: AgentSettings) -> VramReader:
    """The VRAM reader of the beat with the tool time limit and the torch TTL of ``settings``."""
    return VramReader(
        run=partial(run_tool, timeout=settings.vram_timeout_seconds),
        ttl=settings.vram_torch_ttl_seconds,
    )


def config_path(env: Mapping[str, str], given: str | None = None) -> Path:
    """The agent config file: ``given``, ``LW_AGENT_CONFIG``, or the file of the current release."""
    if given:
        return Path(given)
    if env.get("LW_AGENT_CONFIG"):
        return Path(env["LW_AGENT_CONFIG"])
    return Path(env.get("LW_RELEASE_ROOT") or DEFAULT_RELEASE_ROOT) / "current" / CONFIG_NAME


def load_agent_settings(path: Path) -> AgentSettings:
    """Reads and checks the agent config. Raises ``gpu.host.config`` with the path."""
    try:
        text = path.read_text(encoding="utf-8")
        data: Any = json.loads(text) if path.suffix == ".json" else tomllib.loads(text)
        return AgentSettings.model_validate(data)
    except (OSError, ValueError, ValidationError) as error:
        # ValidationError and the JSON and TOML decode errors are all ValueError subclasses.
        raise LaunchwrightError(
            "gpu.host.config",
            f"cannot read the agent config {path}: {error}",
            context={"config": str(path)},
        ) from error


def _required(env: Mapping[str, str], key: str) -> str:
    value = env.get(key, "")
    if not value:
        raise LaunchwrightError("gpu.host.env", f"{key} is not set", context={"key": key})
    return value


def _host_classes(providers: Mapping[str, Any]) -> dict[str, Any]:
    """The provider classes of ``providers`` that declare ``host_keys``, in their order."""
    return {
        name: factory
        for name, factory in providers.items()
        if isinstance(getattr(factory, "host_keys", None), HostKeys)
    }


def host_provider(
    env: Mapping[str, str],
    *,
    transport: httpx.BaseTransport | None = None,
    providers: Mapping[str, Any] | None = None,
) -> tuple[GpuProvider, str]:
    """The provider driver and the machine id of this host, from the platform env.

    ``providers`` defaults to the drivers of ``GpuFleetManager``. A provider class that declares
    ``host_keys`` takes part: the first whose machine id key is set names this host.
    """
    classes = _host_classes(GpuFleetManager.drivers if providers is None else providers)
    name = env.get("LW_GPU_PROVIDER") or next(
        (n for n, cls in classes.items() if env.get(cls.host_keys.machine_id)), ""
    )
    cls = classes.get(name)
    if cls is None:
        raise LaunchwrightError(
            "gpu.host.provider",
            "cannot tell the provider of this machine: set LW_GPU_PROVIDER to "
            + " or ".join(classes),
            context={"provider": name or None},
        )
    keys: HostKeys = cls.host_keys
    machine = env.get("LW_MACHINE_ID") or _required(env, keys.machine_id)
    provider: GpuProvider = cls({"apiKey": _required(env, keys.api_key)}, transport=transport)
    if not provider.supports(SELF_DESTROY):
        raise LaunchwrightError(
            "gpu.host.provider",
            f"provider {name} cannot destroy its own machine",
            context={"provider": name},
        )
    return provider, machine


def host_join(
    settings: AgentSettings, env: Mapping[str, str], port: Callable[[], int] = free_port
) -> TailnetJoin | None:
    """The join of this host, or None without ``LW_JOIN_KEY``. ``LW_JOIN_SERVER`` is the server,
    and ``LW_HOST_ID`` gives the node name. The two binaries get the env without the join key
    and the broker token. The agent joins before its first broker call, sends each broker call
    through the HTTP proxy of the join, and gives a replica the proxy URL as ``LW_BROKER_PROXY``.
    A join that fails ends the agent with exit code 1. At stop, the agent logs the node out."""
    key = env.get(JOIN_KEY)
    if not key:
        return None
    tools_env = {k: v for k, v in env.items() if k not in (JOIN_KEY, BROKER_TOKEN)}
    return TailnetJoin(
        key,
        _required(env, JOIN_SERVER),
        node_name(_required(env, HOST_ID)),
        settings.join,
        env=tools_env,
        port=port,
    )


async def run_agent(
    settings: AgentSettings,
    env: Mapping[str, str],
    *,
    once: bool = False,
    transport: httpx.AsyncBaseTransport | None = None,
    spawner: ProcessSpawner | None = None,
    stop: asyncio.Event | None = None,
    vram: Callable[[], VramReading] | None = None,
    join_port: Callable[[], int] = free_port,
    processes: ProcessTable | None = None,
) -> HostAgent:
    """Runs the agent until ``stop`` and the drain end, or for one tick with ``once``.
    ``join_port`` gives the port of the HTTP proxy of a host join. ``processes`` is the process
    table of the orphan reaper; without it, only the subprocess spawner on Linux reaps."""
    url, token = _required(env, "LW_BROKER_URL"), _required(env, "LW_BROKER_TOKEN")
    join = host_join(settings, env, join_port)
    # A replica and the update command never see the join key.
    own_env = {k: v for k, v in env.items() if k != JOIN_KEY}
    proxy = await join.start() if join is not None else None
    client = HttpBrokerClient(url, token, transport=transport, proxy=proxy)
    try:
        agent = _host_agent(settings, own_env, client, spawner, vram, proxy, processes)
        if once:
            await agent.start()
            await agent.tick()
            return agent
        if stop is None:
            stop = asyncio.Event()
            stop_on_signals(stop)
        await agent.run(stop)
        return agent
    finally:
        await client.close()
        if join is not None:
            await join.stop()


def _host_agent(
    settings: AgentSettings,
    env: Mapping[str, str],
    client: HttpBrokerClient,
    spawner: ProcessSpawner | None,
    vram: Callable[[], VramReading] | None,
    proxy: str | None,
    processes: ProcessTable | None,
) -> HostAgent:
    if spawner is None:
        current = settings.current
        spawner = SubprocessSpawner(dict(env), cwd=str(current) if current.is_dir() else None)
        if processes is None and sys.platform.startswith("linux"):
            processes = LinuxProcessTable()
    # The state folder names the agent: two agents of one host need two state folders.
    reaper = (
        OrphanReaper(
            processes,
            os.path.abspath(settings.state_dir),
            grace=settings.reap_grace_seconds,
        )
        if processes is not None
        else None
    )
    update = (
        CommandUpdate(settings.update_command, env, settings.update_timeout_seconds)
        if settings.update_command
        else None
    )
    replica_env = {"LW_RELEASE_ROOT": settings.release_root}
    if proxy is not None:
        replica_env[BROKER_PROXY] = proxy
    return HostAgent(
        client,
        spawner,
        settings,
        replica_env=replica_env,
        update=update,
        vram=vram_reader(settings) if vram is None else vram,
        reaper=reaper,
    )


def build_watchdog(
    settings: AgentSettings,
    env: Mapping[str, str],
    *,
    transport: httpx.BaseTransport | None = None,
    clock: Callable[[], float] | None = None,
) -> HostWatchdog:
    """The host watchdog over the beat file of the agent and this machine's provider."""
    provider, machine = host_provider(env, transport=transport)
    beat = BeatFile(Path(settings.state_dir) / "broker-beat")
    return HostWatchdog(
        provider,
        machine,
        beat,
        deadline_seconds=settings.watchdog.deadline_seconds,
        check_seconds=settings.watchdog.check_seconds,
        clock=clock or time.time,
    )


def _parser(prog: str, what: str) -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog=prog, description=what)
    parser.add_argument("--config", help="the agent config (TOML or JSON)")
    parser.add_argument("--once", action="store_true", help="one pass, then exit")
    return parser


def agent_main(
    argv: Sequence[str] | None = None,
    env: Mapping[str, str] | None = None,
    err: TextIO = sys.stderr,
) -> int:
    """The console script ``lw-gpu-agent``."""
    args = _parser("lw-gpu-agent", "The GPU host agent").parse_args(argv)
    environ = dict(os.environ if env is None else env)
    try:
        settings = load_agent_settings(config_path(environ, args.config))
        agent = asyncio.run(run_agent(settings, environ, once=args.once))
    except LaunchwrightError as error:
        err.write(f"lw-gpu-agent: {error}\n")
        return 2 if error.code in {"gpu.host.config", "gpu.host.env"} else 1
    err.write(f"lw-gpu-agent: stopped, {len(agent.replicas)} replicas left\n")
    return 0


async def _watch(watchdog: HostWatchdog, once: bool) -> bool:
    if once:
        await asyncio.to_thread(watchdog.check)
        return watchdog.destroyed
    stop = asyncio.Event()
    stop_on_signals(stop)
    await watchdog.run(stop)
    return watchdog.destroyed


def watchdog_main(
    argv: Sequence[str] | None = None,
    env: Mapping[str, str] | None = None,
    err: TextIO = sys.stderr,
    *,
    transport: httpx.BaseTransport | None = None,
) -> int:
    """The console script ``lw-gpu-watchdog``."""
    args = _parser("lw-gpu-watchdog", "The GPU host watchdog").parse_args(argv)
    environ = dict(os.environ if env is None else env)
    try:
        settings = load_agent_settings(config_path(environ, args.config))
        watchdog = build_watchdog(settings, environ, transport=transport)
        destroyed = asyncio.run(_watch(watchdog, args.once))
    except LaunchwrightError as error:
        err.write(f"lw-gpu-watchdog: {error}\n")
        return 2 if error.code.startswith("gpu.host.") else 1
    if destroyed:
        err.write(f"lw-gpu-watchdog: destroyed machine {watchdog.machine_id}\n")
        return DESTROYED_EXIT
    return 0


if __name__ == "__main__":
    raise SystemExit(agent_main())
