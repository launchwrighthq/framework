"""The host agent: beat, one replica process per service in its family interpreter, drain, kill
on stall, readiness probe and restart backoff.

Each ``tick``:

1. beat the broker with the running code (``running_code`` of ``gpu-image``) and the VRAM
   reading; an answered beat touches the watchdog beat file;
2. a beat that says ``drain`` stops new replicas and sends SIGTERM to every replica;
3. a replica that exited is removed, and spawned again after its restart wait unless the agent
   drains (``readiness.py``);
4. a replica whose last progress is older than the stall time of its service is killed and
   spawned again after its restart wait;
5. a replica that fails its readiness probe is killed and spawned again after its restart wait;
6. while it drains, a replica still alive after ``drain_seconds`` is killed;
7. when the running code changes (a ``gpu-image`` overlay update moved ``current``), every
   replica gets SIGTERM, ends its call and exits, and step 3 spawns it on the new code at once;
8. a beat that names another code starts the update hook once for that code;
9. the service settings of a beat replace the values of the agent file
   (``service_settings.py``). A new timeout holds at once. A new number of copies gives every
   replica of that entry SIGTERM, and the new copies start when the last one ended its call.

Before its first spawn, the agent ends the replicas that an earlier run of it left behind
(``orphans.py``).

The agent runs only the services that both its settings and the broker registration name. An
entry with ``services`` runs one process for every listed service: the process claims the
calls of each, so one model server serves them. A replica gets ``replica_env``, the ``env`` of
its entry, then the agent keys. The register and
each beat report the state of each service (``ServiceBeat``). The agent file is code in the image,
and an untrusted host gets it as it is: no secret goes in it (``ServiceSpec._env``).
"""

from __future__ import annotations

import asyncio
import logging
import re
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Annotated, Literal

from launchwright.gpu_image import RunningCode, running_code
from launchwright.kernel import Clock, LaunchwrightError, SystemClock
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)
from pydantic.alias_generators import to_camel

from ...broker.services.wire import (
    MAX_COPIES,
    MAX_SERVICES,
    SERVICE_VERSION,
    BeatReply,
    CodeReport,
    ServiceBeat,
    ServiceTuning,
)
from ...fleet.services.env import SECRET_VALUE
from ...watchdog.services.watchdog import BeatFile
from .client import BrokerClient
from .join import JoinTools
from .orphans import GRACE_SECONDS, OrphanReaper
from .process import ProcessSpawner, ReplicaProcess, ReplicaSpec
from .readiness import (
    PROBE_TIMEOUT_SECONDS,
    HttpProbe,
    Probe,
    RestartPolicy,
    Waiting,
    restart_delay,
)
from .service_settings import with_settings
from .vram import TIMEOUT_SECONDS as VRAM_TIMEOUT_SECONDS
from .vram import TORCH_TTL_SECONDS, VramReading

log = logging.getLogger("launchwright.gpu.agent")

_CONFIG = ConfigDict(extra="forbid", alias_generator=to_camel, populate_by_name=True)
#: Seconds that one run of ``updateCommand`` may take: a pull of the overlay, a restart, a check.
UPDATE_TIMEOUT = 1800.0
#: The name of a service env key. ``LW_`` names belong to the agent and the fleet.
ENV_NAME = re.compile(r"^[A-Z][A-Z0-9_]{0,63}$")
#: A service name: a job kind. No comma, because ``LW_REPLICA_SERVICES`` joins them with one.
ServiceName = Annotated[str, StringConstraints(min_length=1, max_length=200, pattern=r"^[^,]+$")]


class ServiceSpec(BaseModel):
    """One entry of the agent file. ``entry`` is ``module:function``, run in the family venv.

    ``name`` names one service; ``services`` names several, served by one process.
    ``ready_url`` answers 2xx once a replica serves; ``{index}`` in it names the replica."""

    model_config = _CONFIG

    name: ServiceName | None = None
    services: list[ServiceName] | None = Field(default=None, min_length=1, max_length=MAX_SERVICES)
    family: str = Field(min_length=1)
    entry: str = Field(pattern=r"^[A-Za-z_][\w.]*:[A-Za-z_]\w*$")
    replicas: int = Field(default=1, ge=1, le=MAX_COPIES)
    stall_seconds: float = Field(default=600.0, gt=0)
    ready_url: str | None = Field(default=None, pattern=r"^https?://")
    ready_seconds: float = Field(default=600.0, gt=0)
    probe_failures: int = Field(default=3, ge=1)
    #: More env of each replica of the service, over ``replica_env``.
    env: dict[str, str] = {}
    #: More argv of each replica, after ``entry``.
    args: list[str] = []
    #: The version that the beat reports. The broker gives the host only calls of it.
    version: str | None = Field(default=None, pattern=SERVICE_VERSION)
    #: The version of single services of an entry with ``services``. A service with no key
    #: here reports ``version``.
    versions: dict[ServiceName, Annotated[str, StringConstraints(pattern=SERVICE_VERSION)]] = {}

    @field_validator("env")
    @classmethod
    def _env(cls, env: dict[str, str]) -> dict[str, str]:
        for name, value in env.items():
            if not ENV_NAME.match(name):
                raise ValueError(f"env name {name!r} does not match {ENV_NAME.pattern}")
            if name.startswith("LW_"):
                raise ValueError(f"env name {name} starts with LW_, which the agent reserves")
            if SECRET_VALUE.search(value):
                raise ValueError(f"env {name} holds a connection string; the agent file ships it")
        return env

    @model_validator(mode="after")
    def _one_form(self) -> ServiceSpec:
        if (self.name is None) == (self.services is None):
            raise ValueError("an entry takes name or services, not both and not neither")
        if self.services is not None and len(set(self.services)) != len(self.services):
            raise ValueError(f"services {self.services} name one service twice")
        unknown = sorted(set(self.versions) - set(self.services or ()))
        if unknown:
            raise ValueError(f"versions name services outside services of the entry: {unknown}")
        return self

    @property
    def names(self) -> list[str]:
        """Each service of the entry, in file order."""
        return self.services if self.services is not None else [self.name or ""]

    @property
    def replica_key(self) -> str:
        """The name of the replicas and progress files of the entry: its first service."""
        return self.names[0]

    def version_of(self, name: str) -> str | None:
        """The version that the beat reports for service ``name`` of the entry."""
        return self.versions.get(name, self.version)


class WatchdogTiming(BaseModel):
    """The host watchdog: the silence that ends the host, and the check interval."""

    model_config = _CONFIG

    deadline_seconds: float = Field(default=900.0, gt=0)
    check_seconds: float = Field(default=60.0, gt=0)

    @model_validator(mode="after")
    def _shorter(self) -> WatchdogTiming:
        if self.check_seconds >= self.deadline_seconds:
            raise ValueError("watchdog.checkSeconds must be shorter than watchdog.deadlineSeconds")
        return self


class AgentSettings(BaseModel):
    """``families`` maps a family name to its interpreter, for example
    ``{"speech": "/opt/svc/speech/bin/python"}`` (the venv layout of a ``gpu-image`` image).

    ``release_root`` is the release folder of ``gpu-image`` (its ``host.root``): ``current``
    points at the running code. The replicas start in ``<release_root>/current`` when it exists.

    ``update_command`` takes the overlay of the code that the pool names, for example
    ``["lw-gpu", "--config", "/etc/lw/gpu.toml", "update", "--host"]``. The agent starts it once
    per code with ``LW_TARGET_CODE`` set and does not wait for it.
    """

    model_config = _CONFIG

    families: dict[str, str]
    services: list[ServiceSpec]
    beat_seconds: float = Field(default=30.0, gt=0)
    drain_seconds: float = Field(default=300.0, ge=0)
    state_dir: str = "/tmp/lw-gpu-host"
    release_root: str = Field(default="/opt/lw", min_length=1)
    update_command: list[str] = []
    #: A run of ``update_command`` past this many seconds is killed.
    update_timeout_seconds: float = Field(default=UPDATE_TIMEOUT, gt=0)
    #: The time limit of one readiness probe of a replica.
    probe_timeout_seconds: float = Field(default=PROBE_TIMEOUT_SECONDS, gt=0)
    #: The time limit of one ``nvidia-smi`` or torch VRAM reading.
    vram_timeout_seconds: float = Field(default=VRAM_TIMEOUT_SECONDS, gt=0)
    #: A torch VRAM reading stays this long, because a torch import takes seconds.
    vram_torch_ttl_seconds: float = Field(default=TORCH_TTL_SECONDS, ge=0)
    watchdog: WatchdogTiming = Field(default_factory=WatchdogTiming)
    restart: RestartPolicy = Field(default_factory=RestartPolicy)
    #: The binaries of the host join. The agent runs them only with a join key.
    join: JoinTools = Field(default_factory=JoinTools)
    #: The wait between SIGTERM and SIGKILL to a replica that an earlier agent run left.
    reap_grace_seconds: float = Field(default=GRACE_SECONDS, ge=0)

    @model_validator(mode="after")
    def _families(self) -> AgentSettings:
        unknown = sorted({s.family for s in self.services} - set(self.families))
        if unknown:
            raise ValueError(f"services name unknown families: {unknown}")
        names = [n for s in self.services for n in s.names]
        twice = sorted({n for n in names if names.count(n) > 1})
        if twice:
            raise ValueError(f"a service is in more than one entry: {twice}")
        return self

    @property
    def current(self) -> Path:
        """The link to the running release."""
        return Path(self.release_root) / "current"


@dataclass
class Replica:
    spec: ReplicaSpec
    stall_seconds: float
    process: ReplicaProcess
    started: float
    restarts: int = 0
    #: When the replica first passed its readiness probe, or None while it is not ready.
    ready_at: float | None = None
    probe_failures: int = 0
    #: The agent ended it on purpose (a new release or a new number of copies): its exit is not
    #: a failure.
    planned: bool = False


@dataclass
class TickResult:
    beat: bool
    draining: bool
    spawned: list[str] = field(default_factory=list)
    exited: list[str] = field(default_factory=list)
    stalled: list[str] = field(default_factory=list)
    killed: list[str] = field(default_factory=list)
    #: Replicas that passed their first readiness probe in this tick.
    ready: list[str] = field(default_factory=list)
    #: Replicas killed because they failed the readiness probe.
    unready: list[str] = field(default_factory=list)
    #: Replicas that wait for a restart after a backoff.
    waiting: list[str] = field(default_factory=list)
    #: Replicas past ``maxRestarts``: they stay down until the agent starts again.
    failed: list[str] = field(default_factory=list)
    #: The code half that runs now, when it changed in this tick.
    released: str | None = None
    #: The code that the beat named and that the update hook started to take in this tick.
    updating: str | None = None


def _name(key: tuple[str, int]) -> str:
    return f"{key[0]}#{key[1]}"


class HostAgent:
    def __init__(
        self,
        client: BrokerClient,
        spawner: ProcessSpawner,
        settings: AgentSettings,
        *,
        replica_env: dict[str, str] | None = None,
        clock: Clock | None = None,
        code: Callable[[], RunningCode] | None = None,
        update: Callable[[str], None] | None = None,
        vram: Callable[[], VramReading] | None = None,
        probe: Probe | None = None,
        reaper: OrphanReaper | None = None,
    ) -> None:
        self.client = client
        self.spawner = spawner
        self.settings = settings
        self.replica_env = dict(replica_env or {})
        self.clock: Clock = clock or SystemClock()
        self.beat_file = BeatFile(Path(settings.state_dir) / "broker-beat")
        self.allowed: set[str] = set()
        self.replicas: dict[tuple[str, int], Replica] = {}
        self.draining = False
        self.drain_started: float | None = None
        self.read_code = code or (lambda: running_code(settings.release_root))
        self.update = update
        self.vram = vram
        self.probe: Probe = probe or HttpProbe(settings.probe_timeout_seconds)
        self.reaper = reaper
        self.running = self.read_code()
        #: The last code that the update hook started to take.
        self.requested: str | None = None
        #: Replicas that wait for their restart.
        self.waiting: dict[tuple[str, int], Waiting] = {}
        #: Replicas past ``maxRestarts``.
        self.failed: set[tuple[str, int]] = set()
        #: Each entry by its replica key, with the live settings of the last beat.
        self.services = {s.replica_key: s for s in settings.services}
        #: The entries whose replicas end for a new number of copies.
        self.resizing: set[str] = set()

    def report(self, running: RunningCode) -> CodeReport:
        return CodeReport.model_validate(running.as_dict())

    def _pick_up_release(self, running: RunningCode, result: TickResult) -> None:
        """After an overlay swap, end every replica; the next ticks spawn them on the new code."""
        if running == self.running:
            return
        changed = running.code != self.running.code
        self.running = running
        if not changed:
            return
        result.released = running.code
        log.info("new code; replicas restart", extra={"code": running.code})
        for replica in self.replicas.values():
            self._retire(replica)

    @staticmethod
    def _retire(replica: Replica) -> None:
        """Ask a replica to end its call and exit, once."""
        if not replica.planned:
            replica.planned = True
            replica.process.terminate()

    def _take_settings(self, given: Mapping[str, ServiceTuning] | None) -> None:
        """Put the live settings in force. None is a broker that knows none: the values stay."""
        if given is None:
            return
        for entry in self.settings.services:
            key = entry.replica_key
            old, new = self.services[key], with_settings(entry, given)
            if new == old:
                continue
            self.services[key] = new
            log.info("new service settings", extra={"service": key, "copies": new.replicas})
            own = [replica for (name, _), replica in self.replicas.items() if name == key]
            for replica in own:
                replica.stall_seconds = new.stall_seconds
            if new.replicas != old.replicas:
                self._resize(key, own)

    def _resize(self, key: str, own: list[Replica]) -> None:
        """End the replicas of an entry, so ``_fill`` starts its new number of copies."""
        self.resizing.add(key)
        self.waiting = {k: w for k, w in self.waiting.items() if k[0] != key}
        self.failed = {k for k in self.failed if k[0] != key}
        for replica in own:
            self._retire(replica)

    def _take_code(self, target: str | None, result: TickResult) -> None:
        """Start the update hook once for a code that the pool names and the host does not run."""
        if target is None or target == self.running.code or target == self.requested:
            return
        self.requested = target
        if self.update is None:
            log.warning("the pool names another code; no update command", extra={"code": target})
            return
        log.info("taking the code of the pool", extra={"code": target})
        result.updating = target
        self.update(target)

    def service_beats(self) -> list[ServiceBeat]:
        """The state of each service of the settings: ``failed`` when a replica passed
        ``maxRestarts``, ``waiting`` when one waits for its restart, ``starting`` when one is not
        ready or not spawned yet, else ``ready``. Each service of an entry with ``services``
        reports the state of the shared process."""
        failed_restarts = self.settings.restart.max_restarts + 1
        beats: list[ServiceBeat] = []
        for service in self.services.values():
            keys = [(service.replica_key, i) for i in range(service.replicas)]
            live = [self.replicas[k] for k in keys if k in self.replicas]
            waiting = [self.waiting[k] for k in keys if k in self.waiting]
            failed = [k for k in keys if k in self.failed]
            ready = sum(1 for r in live if r.ready_at is not None)
            state: Literal["starting", "ready", "waiting", "failed"] = "ready"
            if failed:
                state = "failed"
            elif waiting:
                state = "waiting"
            elif ready < len(keys):
                state = "starting"
            restarts = (
                sum(r.restarts for r in live)
                + sum(w.restarts for w in waiting)
                + failed_restarts * len(failed)
            )
            beats.extend(
                ServiceBeat(
                    name=name,
                    state=state,
                    ready=ready,
                    live=len(live),
                    restarts=restarts,
                    version=service.version_of(name),
                )
                for name in service.names
            )
        return beats

    async def start(self) -> None:
        """End the replicas of an earlier run, then register with the broker and report the
        running code and the services. The broker names the services that the token allows."""
        if self.reaper is not None:
            await self.reaper.reap()
        self.running = self.read_code()
        reply = await self.client.register(
            self.report(self.running), services=self.service_beats()
        )
        listed = {n for s in self.settings.services for n in s.names}
        self.allowed = listed & set(reply.services)
        self.beat_file.touch()

    def busy(self) -> int:
        return sum(1 for r in self.replicas.values() if r.process.busy())

    def _spec(self, service: ServiceSpec, index: int) -> ReplicaSpec:
        """The replica claims only the services of the entry that the registration allows."""
        progress = Path(self.settings.state_dir) / "progress" / f"{service.replica_key}-{index}"
        marker = self.reaper.marker if self.reaper is not None else {}
        return ReplicaSpec(
            service=service.replica_key,
            index=index,
            interpreter=self.settings.families[service.family],
            entry=service.entry,
            env={**self.replica_env, **service.env, **marker},
            progress_file=progress,
            args=tuple(service.args),
            services=tuple(n for n in service.names if n in self.allowed),
        )

    def _spawn(
        self, service: ServiceSpec, index: int, restarts: int, now: float, result: TickResult
    ) -> None:
        spec = self._spec(service, index)
        key = (service.replica_key, index)
        try:
            process = self.spawner.spawn(spec)
        except LaunchwrightError as error:
            log.error("replica spawn failed", extra={"service": key[0], "code": error.code})
            self._schedule(key, restarts + 1, now, result)
            return
        started = self.clock.timestamp()
        # A service without a readiness URL is ready when it starts.
        ready_at = None if service.ready_url else started
        self.replicas[key] = Replica(
            spec, service.stall_seconds, process, started, restarts, ready_at
        )
        result.spawned.append(_name(key))

    def _restarts_after(self, replica: Replica, now: float) -> int:
        """The restart number of the next start. A planned exit or a stable replica starts over."""
        stable = self.settings.restart.stable_seconds
        if replica.planned:
            return 0
        if replica.ready_at is not None and now - replica.ready_at >= stable:
            return 1
        return replica.restarts + 1

    def _schedule(
        self, key: tuple[str, int], restarts: int, now: float, result: TickResult
    ) -> None:
        """Hold the next start of a replica for its restart wait, or mark it failed."""
        policy = self.settings.restart
        if restarts > policy.max_restarts:
            self.failed.add(key)
            result.failed.append(_name(key))
            log.error("replica failed too often; it stays down", extra={"replica": _name(key)})
            return
        delay = restart_delay(restarts, policy)
        self.waiting[key] = Waiting(restarts, now + delay)
        if delay > 0:
            result.waiting.append(_name(key))

    def _end(self, key: tuple[str, int], replica: Replica, now: float, result: TickResult) -> None:
        del self.replicas[key]
        if key[1] >= self.services[key[0]].replicas:
            return
        self._schedule(key, self._restarts_after(replica, now), now, result)

    def drain(self) -> None:
        """Take no new work: SIGTERM to every replica, which ends its call and exits."""
        if self.draining:
            return
        self.draining = True
        self.drain_started = self.clock.timestamp()
        for replica in self.replicas.values():
            replica.process.terminate()

    async def _beat(self, running: RunningCode) -> BeatReply | None:
        """Beat the broker. Return its answer, or None when it gave none.

        The VRAM reader starts ``nvidia-smi`` or a torch child (up to 10 seconds each), so it
        runs in a worker thread and the probes and the stop event keep the loop."""
        reading = await asyncio.to_thread(self.vram) if self.vram is not None else None
        try:
            reply = await self.client.beat(
                self.busy(), self.report(running), vram=reading, services=self.service_beats()
            )
        except LaunchwrightError as error:
            # The watchdog ends the host when the broker stays silent past its deadline.
            log.warning("broker beat failed", extra={"code": error.code})
            return None
        self.beat_file.touch()
        return reply

    async def _ready(
        self, service: ServiceSpec, replica: Replica, now: float, result: TickResult
    ) -> bool:
        """Probe one replica. False when it must restart (``readiness.py``)."""
        if service.ready_url is None:
            return True
        ok = await self.probe(service.ready_url.replace("{index}", str(replica.spec.index)))
        if replica.ready_at is None:
            if ok:
                replica.ready_at = now
                result.ready.append(_name((service.replica_key, replica.spec.index)))
                return True
            return now - replica.started <= service.ready_seconds
        replica.probe_failures = 0 if ok else replica.probe_failures + 1
        return replica.probe_failures < service.probe_failures

    async def _watch(self, now: float, result: TickResult) -> None:
        """Steps 3 to 6 of the tick for each replica."""
        for key, replica in list(self.replicas.items()):
            if replica.process.poll() is not None:
                result.exited.append(_name(key))
                if self.draining:
                    del self.replicas[key]
                else:
                    self._end(key, replica, now, result)
                continue
            if self.draining:
                started = self.drain_started or now
                if now - started >= self.settings.drain_seconds:
                    replica.process.kill()
                    result.killed.append(_name(key))
                continue
            progress = replica.process.progress_at() or replica.started
            if now - max(progress, replica.started) > replica.stall_seconds:
                replica.process.kill()
                result.stalled.append(_name(key))
                self._end(key, replica, now, result)
                continue
            # A replica that ends its last call can refuse the probe already.
            if replica.planned:
                continue
            if not await self._ready(self.services[key[0]], replica, now, result):
                replica.process.kill()
                result.unready.append(_name(key))
                self._end(key, replica, now, result)

    def _fill(self, now: float, result: TickResult) -> None:
        """Spawn each missing replica whose restart wait is over."""
        for service in self.services.values():
            if self.allowed.isdisjoint(service.names):
                continue
            if service.replica_key in self.resizing:
                if any(name == service.replica_key for name, _ in self.replicas):
                    continue
                self.resizing.discard(service.replica_key)
            for index in range(service.replicas):
                key = (service.replica_key, index)
                if key in self.replicas or key in self.failed:
                    continue
                waiting = self.waiting.get(key)
                if waiting is not None and now < waiting.at:
                    continue
                self.waiting.pop(key, None)
                self._spawn(service, index, waiting.restarts if waiting else 0, now, result)

    async def tick(self) -> TickResult:
        running = self.read_code()
        reply = await self._beat(running)
        if reply is not None and reply.drain:
            self.drain()
        result = TickResult(reply is not None, self.draining)
        if not self.draining:
            self._pick_up_release(running, result)
            if reply is not None:
                self._take_code(reply.code, result)
                self._take_settings(reply.services)
        now = self.clock.timestamp()
        await self._watch(now, result)
        if not self.draining:
            self._fill(now, result)
        return result

    @property
    def idle(self) -> bool:
        return self.draining and not self.replicas

    async def run(self, stop: asyncio.Event) -> None:
        """Register, then tick every ``beat_seconds``. ``stop`` starts a drain; the loop ends
        when every replica exited."""
        await self.start()
        while True:
            if stop.is_set():
                self.drain()
            await self.tick()
            if self.idle:
                return
            if self.draining:
                await self.clock.sleep(min(1.0, self.settings.beat_seconds))
                continue
            await self._sleep_or_stop(stop)

    async def _sleep_or_stop(self, stop: asyncio.Event) -> None:
        """Waits ``beat_seconds`` on the clock, or until ``stop`` is set."""
        sleep = asyncio.ensure_future(self.clock.sleep(self.settings.beat_seconds))
        stopped = asyncio.ensure_future(stop.wait())
        _, pending = await asyncio.wait({sleep, stopped}, return_when=asyncio.FIRST_COMPLETED)
        for task in pending:
            task.cancel()
        await asyncio.gather(*pending, return_exceptions=True)
