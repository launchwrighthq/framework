"""Translation drift hashes, the same as ``ts/src/services/hashes.mts``."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

Catalog = Mapping[str, Any]


def fnv1a(text: str) -> str:
    """FNV-1a, 32 bit, over UTF-16 code units, as eight lower-case hex digits (as in TS)."""
    data = text.encode("utf-16-le", errors="surrogatepass")
    value = 0x811C9DC5
    for at in range(0, len(data), 2):
        value ^= data[at] | (data[at + 1] << 8)
        value = (value * 0x01000193) & 0xFFFFFFFF
    return f"{value:08x}"


def flatten_catalog(
    catalog: Catalog, prefix: str = "", out: dict[str, str] | None = None
) -> dict[str, str]:
    """Every leaf of a catalog, as ``prefix.path`` to its text."""
    result = {} if out is None else out
    for key, value in catalog.items():
        path = f"{prefix}.{key}" if prefix else key
        if isinstance(value, str):
            result[path] = value
        elif isinstance(value, Mapping):
            flatten_catalog(value, path, result)
    return result


def flatten_namespaces(namespaces: Mapping[str, Catalog]) -> dict[str, str]:
    """The leaves of every namespace, as ``namespace.path`` to text."""
    out: dict[str, str] = {}
    for namespace, catalog in namespaces.items():
        flatten_catalog(catalog, namespace, out)
    return out


def source_hashes(namespaces: Mapping[str, Catalog]) -> dict[str, str]:
    """The manifest: every source leaf to its fingerprint, sorted by key."""
    flat = flatten_namespaces(namespaces)
    return {key: fnv1a(flat[key]) for key in sorted(flat)}


def drifted_keys(manifest: Mapping[str, str], current: Mapping[str, str]) -> list[str]:
    """The keys whose source text changed since the manifest, added and removed keys included."""
    return sorted(k for k in {*manifest, *current} if manifest.get(k) != current.get(k))


def missing_keys(source: Mapping[str, Catalog], target: Mapping[str, Catalog]) -> list[str]:
    """The source keys that a locale has no text for."""
    have = flatten_namespaces(target)
    return sorted(k for k in flatten_namespaces(source) if k not in have)
