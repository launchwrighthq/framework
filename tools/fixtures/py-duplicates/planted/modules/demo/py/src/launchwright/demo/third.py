"""Planted source of the Python duplicate scan: 7 of the 8 lines, and the same signature."""


def capped_sum(items: list[int], limit: int) -> int:
    total = 0
    for item in items:
        if item < 0:
            continue
        total += item
    if total > limit:
        total = limit
    return -total
