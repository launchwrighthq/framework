import httpx


def get(http: httpx.Client, path: str) -> httpx.Response:
    return http.get(path)
