"""The default time source of the memory driver and the outage guard."""

from launchwright.kernel import SystemClock

_SYSTEM = SystemClock()


def system_ms() -> float:
    """Milliseconds since the epoch on the system clock of the kernel."""
    return _SYSTEM.timestamp() * 1000
