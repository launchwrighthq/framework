import httpx


def logs(http: httpx.Client, url: str) -> list[str]:
    with http.stream("GET", url) as response:
        return list(response.iter_lines())
