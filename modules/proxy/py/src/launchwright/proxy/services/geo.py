"""Country nearness by centroid distance. The table is
``fixtures/geo/country-centroids.json``, which the TS side reads too."""

from __future__ import annotations

import json
import math
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from functools import cache

from launchwright.kernel import LaunchwrightError, module_fixture

CENTROIDS_FILE = module_fixture("launchwright.proxy", "geo/country-centroids.json")
EARTH_RADIUS_KM = 6371.0
# Two distances closer than 1 mm are a tie, so float noise never decides; the ISO order does.
TIE_KM = 1e-6


@dataclass(frozen=True)
class Centroid:
    lat: float
    lon: float


type CentroidTable = Mapping[str, Centroid]


@dataclass(frozen=True)
class NearestResult:
    #: The nearest served country, or None when no served country is in the table.
    country: str | None
    #: The codes that the table does not hold: the target or served countries.
    unknown: tuple[str, ...]


@cache
def centroids() -> CentroidTable:
    """The centroid table of the module, read once per process."""
    try:
        raw = json.loads(CENTROIDS_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        raise LaunchwrightError(
            "proxy.geo.table", "Cannot read the country centroid table of the proxy module"
        ) from e
    return {code: Centroid(float(c["lat"]), float(c["lon"])) for code, c in raw.items()}


def distance_km(p: Centroid, q: Centroid) -> float:
    """The haversine distance in km between two centroids."""
    d_lat = math.radians(q.lat - p.lat)
    d_lon = math.radians(q.lon - p.lon)
    h = (
        math.sin(d_lat / 2) ** 2
        + math.cos(math.radians(p.lat)) * math.cos(math.radians(q.lat)) * math.sin(d_lon / 2) ** 2
    )
    return 2 * EARTH_RADIUS_KM * math.asin(min(1.0, math.sqrt(h)))


def nearest_country(
    target: str, served: Iterable[str], table: CentroidTable | None = None
) -> NearestResult:
    """The served country nearest to ``target``, ties to the lower ISO code. A served country
    outside the table is skipped. A target outside the table has no distance: the lowest served
    ISO code wins."""
    known_table = centroids() if table is None else table
    codes = sorted({c.upper() for c in served})
    unknown = [c for c in codes if c not in known_table]
    known = [c for c in codes if c in known_table]
    want = target.upper()
    origin = known_table.get(want)
    if origin is None:
        return NearestResult(known[0] if known else None, (want, *unknown))
    best: str | None = None
    best_km = math.inf
    for code in known:
        km = distance_km(origin, known_table[code])
        if km < best_km - TIE_KM:
            best_km = km
            best = code
    return NearestResult(best, tuple(unknown))
