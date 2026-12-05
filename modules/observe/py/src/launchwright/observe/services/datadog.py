"""The Datadog sites. It mirrors ``services/datadog.mts``.

A driver builds its intake host from the site, so the site is an allowlist. A free text site
could send the API key to another host.
"""

from typing import Literal

type DatadogSite = Literal[
    "datadoghq.com",
    "us3.datadoghq.com",
    "us5.datadoghq.com",
    "datadoghq.eu",
    "ap1.datadoghq.com",
    "ap2.datadoghq.com",
    "ddog-gov.com",
]
