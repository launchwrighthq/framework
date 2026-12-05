"""Planted source of the Python duplicate scan: a copy of the body of first.py."""


def bounded_total(items: list[int], limit: int) -> int:
    total = 0
    for item in items:
        if item < 0:
            continue
        total += item
    if total > limit:
        total = limit
    return total
