"""A registry in memory, for the tests of code that resolves image digests."""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass
class FakeRegistry:
    """``tags`` maps ``(repository, tag)`` to a digest. ``lookups`` lists each lookup in order."""

    tags: dict[tuple[str, str], str] = field(default_factory=dict)
    lookups: list[tuple[str, str]] = field(default_factory=list)

    def digest(self, repository: str, tag: str) -> str | None:
        self.lookups.append((repository, tag))
        return self.tags.get((repository, tag))
