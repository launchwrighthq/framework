import httpx


async def list_proxies(client: httpx.AsyncClient, url: str) -> httpx.Response:
    # client.request( in a comment is not a call.
    return await client.request("GET", url)
