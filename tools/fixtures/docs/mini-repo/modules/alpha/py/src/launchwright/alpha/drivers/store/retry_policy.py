"""The retry policy that the store drivers share."""


def backoff(attempt: int) -> float:
    """The wait before retry `attempt`, in seconds."""
    return 0.1 * 2**attempt
