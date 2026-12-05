"""Gives the merged font its family name, a fixed version and a fixed date.

A fixed date makes two builds give the same bytes.
"""

import sys

from fontTools.ttLib import TTFont

FAMILY = "Launchwright Sans"
# 2026-11-11 00:00 UTC in seconds since 1904-01-01, the epoch of the head table.
FIXED_DATE = 3_945_628_800


def main(src: str, dst: str, weight: str) -> None:
    font = TTFont(src, recalcTimestamp=False)
    names = {
        1: FAMILY,
        2: weight,
        3: f"{FAMILY} {weight} 1.000; derived from Noto Sans, "
        "Noto Sans Arabic UI and Noto Sans Hebrew",
        4: f"{FAMILY} {weight}",
        5: "Version 1.000",
        6: f"LaunchwrightSans-{weight}",
        16: FAMILY,
        17: weight,
    }
    table = font["name"]
    for name_id in [*names, 21, 22]:
        table.removeNames(nameID=name_id)
    for name_id, value in names.items():
        table.setName(value, name_id, 3, 1, 0x409)
        table.setName(value, name_id, 1, 0, 0)
    font["head"].fontRevision = 1.0
    font["head"].created = FIXED_DATE
    font["head"].modified = FIXED_DATE
    font.save(dst, reorderTables=True)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2], sys.argv[3])
