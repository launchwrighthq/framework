"""The ``victoriametrics`` metrics driver. It mirrors ``drivers/metrics/victoriametrics.mts``."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from typing import Any, ClassVar

from launchwright.kernel import SectionModel, Target
from launchwright.observe.drivers.metrics.contract import Tags
from launchwright.observe.services.aggregate import BufferedMetricsDriver, Series
from launchwright.observe.services.http import Transport, post, urllib_transport
from pydantic import AnyHttpUrl, ConfigDict, Field
from pydantic.alias_generators import to_camel


class VictoriaMetricsSettings(SectionModel):
    """Config of the ``victoriametrics`` driver. It takes the TS key names."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")
    ts_keys: ClassVar[frozenset[str]] = frozenset({"timeoutMs"})

    url: AnyHttpUrl
    """The base URL, for example ``http://victoriametrics:8428``, or a vminsert prefix."""
    optional: bool = False
    """True: ``MetricsManager`` leaves this driver out when ``url`` is absent or empty."""
    labels: dict[str, str] = Field(default_factory=dict)
    """Labels on every series. Without ``instance``, the driver adds the one of its target."""
    authorization: str | None = Field(default=None, min_length=1)
    interval_ms: int = Field(default=60_000, ge=0)
    """The interval of the flush timer of ``ObserveFlush``. 0 turns the timer off."""


def metric_name(name: str) -> str:
    """Keep letters, digits, ``_``, ``:`` and ``.``. VictoriaMetrics accepts a dot in a name."""
    return re.sub(r"^(?=[0-9])", "_", re.sub(r"[^A-Za-z0-9_:.]", "_", name))


def label_name(name: str) -> str:
    """Keep letters, digits and ``_``, the Prometheus rule."""
    return re.sub(r"^(?=[0-9])", "_", re.sub(r"[^A-Za-z0-9_]", "_", name))


def _label_value(v: str) -> str:
    return v.replace("\\", "\\\\").replace('"', '\\"').replace("\n", "\\n")


def _labels(tags: Tags) -> str:
    parts = [f'{label_name(k)}="{_label_value(v)}"' for k, v in tags.items()]
    return "{" + ",".join(parts) + "}" if parts else ""


def _num(v: float) -> str:
    """A number as JavaScript prints it, so both sides send the same text."""
    return str(int(v)) if float(v).is_integer() else repr(float(v))


@dataclass(frozen=True)
class _Total:
    value: float = 0.0
    sum: float = 0.0
    count: int = 0


class VictoriaMetricsDriver(BufferedMetricsDriver):
    """Sends metrics in the Prometheus text format (``POST <url>/api/v1/import/prometheus``).

    A counter is a running total since the process started. A gauge is the last value. A
    histogram is a summary: quantile 0 is the minimum and quantile 1 the maximum of the interval,
    ``_sum`` and ``_count`` are running totals. Each sample has a millisecond timestamp.
    Without an ``instance`` label in the config, each series takes ``<app>.<process>@<host>``
    of ``target``, so two processes of one app on one host write two series.
    """

    def __init__(
        self,
        cfg: dict[str, Any],
        *,
        transport: Transport | None = None,
        target: Target | None = None,
    ) -> None:
        super().__init__("victoriametrics", ["export"])
        self.settings = VictoriaMetricsSettings.model_validate(cfg)
        instance = target.instance if target is not None else None
        self.labels = {**({"instance": instance} if instance else {}), **self.settings.labels}
        """The labels on every series: the default ``instance``, then ``labels`` of the config."""
        self.interval_ms = self.settings.interval_ms
        self._transport = transport or urllib_transport()
        self._totals: dict[str, _Total] = {}

    async def send(self, series: list[Series]) -> None:
        lines: list[str] = []
        typed: set[str] = set()
        new: dict[str, _Total] = {}
        for s in series:
            name = metric_name(s.name)
            tags = {**self.labels, **s.tags}
            key = json.dumps([s.type, name, _labels(tags)])
            prev = new.get(key) or self._totals.get(key) or _Total()
            if name not in typed:
                lines.append(f"# TYPE {name} {'summary' if s.type == 'histogram' else s.type}")
                typed.add(name)
            ts = str(round(s.end))
            if s.type == "counter":
                total = _Total(prev.value + s.value, prev.sum, prev.count)
                new[key] = total
                lines.append(f"{name}{_labels(tags)} {_num(total.value)} {ts}")
            elif s.type == "gauge":
                lines.append(f"{name}{_labels(tags)} {_num(s.value)} {ts}")
            else:
                total = _Total(prev.value, prev.sum + s.sum, prev.count + s.count)
                new[key] = total
                lines.append(f"{name}{_labels({**tags, 'quantile': '0'})} {_num(s.min)} {ts}")
                lines.append(f"{name}{_labels({**tags, 'quantile': '1'})} {_num(s.max)} {ts}")
                lines.append(f"{name}_sum{_labels(tags)} {_num(total.sum)} {ts}")
                lines.append(f"{name}_count{_labels(tags)} {total.count} {ts}")
        url = f"{str(self.settings.url).rstrip('/')}/api/v1/import/prometheus"
        headers = {"content-type": "text/plain; version=0.0.4"}
        if self.settings.authorization:
            headers["authorization"] = self.settings.authorization
        body = ("\n".join(lines) + "\n").encode()
        await post(self._transport, "observe.metrics.send", "victoriametrics", url, headers, body)
        self._totals.update(new)
