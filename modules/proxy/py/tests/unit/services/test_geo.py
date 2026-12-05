"""The country centroid table of the proxy module."""

from launchwright.proxy.services.geo import centroids


def test_reads_the_shared_centroid_table() -> None:
    assert {"US", "PL", "UA", "DE"} <= set(centroids())
