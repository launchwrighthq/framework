"""Fake replica processes and a fake broker client, for tests of the host agent."""

from __future__ import annotations

import itertools
import signal
from dataclasses import dataclass, field

from launchwright.kernel import LaunchwrightError

from ..agent.services.orphans import HostProcess
from ..agent.services.process import ReplicaSpec
from ..agent.services.vram import VramReading
from ..broker.services.wire import BeatReply, CodeReport, RegisterReply, ServiceBeat, ServiceTuning


@dataclass
class FakeProcess:
    """A replica that a test drives: set ``exit_code``, ``progress`` or ``holding``."""

    spec: ReplicaSpec
    pid: int
    exit_code: int | None = None
    progress: float | None = None
    holding: bool = False
    signals: list[str] = field(default_factory=list)

    def poll(self) -> int | None:
        return self.exit_code

    def terminate(self) -> None:
        self.signals.append("TERM")

    def kill(self) -> None:
        self.signals.append("KILL")
        self.exit_code = -9

    def progress_at(self) -> float | None:
        return self.progress

    def busy(self) -> bool:
        return self.holding


class FakeSpawner:
    """Records each spawn. ``processes`` lists every process in spawn order."""

    def __init__(self) -> None:
        self.processes: list[FakeProcess] = []
        self._pids = itertools.count(1000)

    def spawn(self, spec: ReplicaSpec) -> FakeProcess:
        process = FakeProcess(spec, next(self._pids))
        self.processes.append(process)
        return process

    def live(self, service: str) -> list[FakeProcess]:
        return [p for p in self.processes if p.spec.service == service and p.exit_code is None]


@dataclass
class FakeProcessTable:
    """The processes of a host that a test sets in ``rows``. A signal ends each process it
    reaches, except SIGTERM to a pid in ``stubborn``. ``signals`` lists each signal as
    ``(kind, number, name)``, where kind is ``group`` or ``pid``."""

    rows: list[HostProcess] = field(default_factory=list)
    stubborn: set[int] = field(default_factory=set)
    own_pid: int = 100
    own_group: int = 100
    signals: list[tuple[str, int, str]] = field(default_factory=list)

    def processes(self) -> list[HostProcess]:
        return list(self.rows)

    def signal_group(self, group: int, sig: signal.Signals) -> None:
        self.signals.append(("group", group, sig.name))
        self._end([p for p in self.rows if p.group == group], sig)

    def signal_process(self, pid: int, sig: signal.Signals) -> None:
        self.signals.append(("pid", pid, sig.name))
        self._end([p for p in self.rows if p.pid == pid], sig)

    def _end(self, reached: list[HostProcess], sig: signal.Signals) -> None:
        for process in reached:
            if sig is signal.SIGKILL or process.pid not in self.stubborn:
                self.rows.remove(process)


class FakeBrokerClient:
    """Answers register and beat. ``silent`` makes each beat fail; ``drain`` asks for a drain;
    ``code`` names the code of the pool in each beat reply, and ``settings`` the live service
    settings, with None for a broker that knows none. ``codes`` holds each code report,
    ``vram`` each VRAM reading of a beat, and ``service_reports`` the services of the register
    and of each beat."""

    def __init__(self, services: list[str], host_id: str = "host-1") -> None:
        self.services = services
        self.host_id = host_id
        self.silent = False
        self.drain = False
        self.code: str | None = None
        self.settings: dict[str, ServiceTuning] | None = None
        self.beats: list[int] = []
        self.codes: list[CodeReport | None] = []
        self.vram: list[VramReading | None] = []
        self.service_reports: list[list[ServiceBeat] | None] = []

    async def register(
        self, code: CodeReport | None = None, *, services: list[ServiceBeat] | None = None
    ) -> RegisterReply:
        self.codes.append(code)
        self.service_reports.append(services)
        return RegisterReply(
            host_id=self.host_id, services=self.services, lease_ms=60_000, beat_seconds=30.0
        )

    async def beat(
        self,
        busy: int,
        code: CodeReport | None = None,
        *,
        vram: VramReading | None = None,
        services: list[ServiceBeat] | None = None,
    ) -> BeatReply:
        if self.silent:
            raise LaunchwrightError("gpu.broker.unreachable", "the broker did not answer")
        self.beats.append(busy)
        self.codes.append(code)
        self.vram.append(vram)
        self.service_reports.append(services)
        return BeatReply(drain=self.drain, code=self.code, services=self.settings)


class FakeProbe:
    """A readiness probe that a test drives: ``ok`` maps a URL to its answer (default False).
    ``urls`` lists each probed URL in order."""

    def __init__(self, ok: dict[str, bool] | None = None) -> None:
        self.ok: dict[str, bool] = dict(ok or {})
        self.urls: list[str] = []

    async def __call__(self, url: str) -> bool:
        self.urls.append(url)
        return self.ok.get(url, False)
