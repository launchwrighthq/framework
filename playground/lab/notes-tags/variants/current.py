"""The shipped rule: the first word of the title, in lower case, is the tag."""

from typing import Any


def transform(input: dict[str, Any]) -> dict[str, Any]:
    rows = []
    for note in input["notes.json"]:
        tag = note["title"].split()[0].lower().strip(",")
        rows.append({**note, "tag": tag, "tagCount": 1, "right": tag == note["expected"]})
    right = sum(1 for r in rows if r["right"])
    return {"rows": rows, "metrics": {"tagged": len(rows), "right": right}}
