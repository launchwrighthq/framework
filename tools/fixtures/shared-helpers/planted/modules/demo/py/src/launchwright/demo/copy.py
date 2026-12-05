"""Planted copies of kernel helpers. The shared-helpers guard must find each one."""


def message_of(err: object) -> str:
    return str(err)


def describe_failure(err: Exception) -> str:
    return str(err) or type(err).__name__


def _check_timestamp(raw: str, now_sec: int, tolerance_sec: int) -> int:
    return int(raw)
