"""urllib 로 만든 작은 HTTP 도우미 (외부 라이브러리 없음)."""
from __future__ import annotations

import json
import time
import urllib.error
import urllib.parse
import urllib.request


class HttpError(Exception):
    def __init__(self, status: int, body: str):
        super().__init__(f"HTTP {status}: {body[:300]}")
        self.status = status
        self.body = body


def request(method: str, url: str, params: dict = None, headers: dict = None, body=None, timeout: float = 20.0) -> bytes:
    if params:
        url = url + ("&" if "?" in url else "?") + urllib.parse.urlencode(params)
    data = None
    if body is not None:
        data = json.dumps(body).encode("utf-8") if isinstance(body, (dict, list)) else body
    req = urllib.request.Request(url, data=data, method=method, headers=headers or {})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            return res.read()
    except urllib.error.HTTPError as e:
        raise HttpError(e.code, e.read().decode("utf-8", "replace")) from None


def get_json(url: str, params: dict = None, headers: dict = None, retries: int = 3, wait: float = 2.0):
    last = None
    for attempt in range(retries):
        try:
            return json.loads(request("GET", url, params=params, headers=headers).decode("utf-8"))
        except (urllib.error.URLError, TimeoutError, HttpError) as e:
            last = e
            # 4xx 중 너무 잦은 요청(429)만 다시 시도
            if isinstance(e, HttpError) and e.status < 500 and e.status != 429:
                raise
            time.sleep(wait * (attempt + 1))
    raise last


class Throttle:
    """호출 간격을 지킨다."""

    def __init__(self, interval: float):
        self.interval = interval
        self._last = 0.0

    def wait(self) -> None:
        gap = time.monotonic() - self._last
        if gap < self.interval:
            time.sleep(self.interval - gap)
        self._last = time.monotonic()
