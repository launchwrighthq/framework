"""Planted source of the Python duplicate scan: the 8 body lines that second.py repeats."""


def capped_sum(items: list[int], limit: int) -> int:
    """A docstring is no body line."""
    total = 0
    for item in items:
        if item < 0:
            continue
        total += item
    if total > limit:
        total = limit
    return total
