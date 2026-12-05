"""A short table of words per tag. A title with no word of the table gets no tag."""

from typing import Any

WORDS = {
    "plan": {"plan", "budget", "weekly"},
    "books": {"reading", "book", "quotes"},
    "travel": {"trip", "packing", "flight"},
    "work": {"meeting", "review", "design"},
    "food": {"recipes", "dinner"},
    "health": {"workout", "doctor", "run"},
}


def tag_of(title: str) -> str | None:
    words = {w.strip(",").lower() for w in title.split()}
    return next((tag for tag, table in WORDS.items() if words & table), None)


def transform(input: dict[str, Any]) -> dict[str, Any]:
    rows = []
    for note in input["notes.json"]:
        tag = tag_of(note["title"])
        rows.append({**note, "tag": tag, "tagCount": 0 if tag is None else 1, "right": tag == note["expected"]})
    tagged = sum(1 for r in rows if r["tag"] is not None)
    right = sum(1 for r in rows if r["right"])
    return {"rows": rows, "metrics": {"tagged": tagged, "right": right}}
