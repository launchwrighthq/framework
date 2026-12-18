"""Submodule ``agent``: the host agent, replica processes, the readiness probe, the VRAM reader
and the broker client of a host."""

from .services.agent import (
    AgentSettings,
    HostAgent,
    Replica,
    ServiceSpec,
    TickResult,
    WatchdogTiming,
)
from .services.client import BROKER_PROXY, BrokerClient, HttpBrokerClient
from .services.join import JoinTools, TailnetJoin
from .services.orphans import (
    AGENT_ENV,
    RUN_ENV,
    HostProcess,
    LinuxProcessTable,
    OrphanReaper,
    ProcessTable,
    Reaped,
)
from .services.process import (
    PROGRESS_ENV,
    SERVICE_ENV,
    SERVICES_ENV,
    ProcessSpawner,
    ReplicaProcess,
    ReplicaSpec,
    SubprocessReplica,
    SubprocessSpawner,
    replica_services,
)
from .services.readiness import HttpProbe, Probe, RestartPolicy, restart_delay
from .services.vram import VramReader, VramReading, parse_nvidia_smi

__all__ = [
    "AGENT_ENV",
    "BROKER_PROXY",
    "PROGRESS_ENV",
    "RUN_ENV",
    "SERVICES_ENV",
    "SERVICE_ENV",
    "AgentSettings",
    "BrokerClient",
    "HostAgent",
    "HostProcess",
    "HttpBrokerClient",
    "HttpProbe",
    "JoinTools",
    "LinuxProcessTable",
    "OrphanReaper",
    "Probe",
    "ProcessSpawner",
    "ProcessTable",
    "Reaped",
    "Replica",
    "ReplicaProcess",
    "ReplicaSpec",
    "RestartPolicy",
    "ServiceSpec",
    "SubprocessReplica",
    "SubprocessSpawner",
    "TailnetJoin",
    "TickResult",
    "VramReader",
    "VramReading",
    "WatchdogTiming",
    "parse_nvidia_smi",
    "replica_services",
    "restart_delay",
]
