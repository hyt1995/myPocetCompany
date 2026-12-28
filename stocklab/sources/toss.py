"""토스증권 Open API — 하루봉 과거 시험용 전 종목 일봉만 읽는다 (표준 라이브러리만, 주문 없음).

- GET 만 보낸다 (토큰 발급 POST 하나 빼고). 주문·계좌 API 는 부르지 않는다.
- 키: stocklab/.env 의 TOSS_CLIENT_ID·TOSS_CLIENT_SECRET, 없으면 ~/.tossinvest/credentials.json
  (시장 현황판 수집기와 같은 키를 쓴다. 값은 화면·로그에 찍지 않는다).
- 토큰은 ~/.tossinvest/token.json 에 둔다 (시장 현황판 수집기와 같은 파일 → 서로 무효로 만들지 않음).
  다른 프로그램이 새 토큰을 받아 401 이 나면 한 번 새로 받는다. 장중에는 mpc-stock 과 토큰을 다투니 장 끝나고 돌린다.
- 호출 한도: 그룹별 초당 요청 수를 넘지 않게 쉬어 간다. 429 는 Retry-After 만큼 기다린다. 403 은 허용 IP 미등록.
- 토스증권 자료는 투자자 본인의 매매 목적으로만 쓴다. 노트북 stocklab/data/ 에만 저장, 저장소에 올리지 않는다.
- 호출 방식은 시장 현황판의 day-trader-skill-kr(MIT) krcommon/toss.py 를 참고해 새로 썼다 (모듈끼리 코드를 나눠 쓰지 않음).
"""
from __future__ import annotations

import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request

BASE = "https://openapi.tossinvest.com"
TPS = {"AUTH": 4, "STOCK_ALL": 1, "MARKET_DATA_CHART": 10}
MAX_RETRY = 4
TOKEN_MARGIN = 300


class TossError(Exception):
    def __init__(self, msg, status=None):
        super().__init__(msg)
        self.status = status


def home_dir() -> str:
    return os.path.join(os.path.expanduser("~"), ".tossinvest")


def find_credentials(env=None):
    env = os.environ if env is None else env
    cid, sec = (env.get("TOSS_CLIENT_ID") or "").strip(), (env.get("TOSS_CLIENT_SECRET") or "").strip()
    if cid and sec:
        return cid, sec
    path = os.path.join(home_dir(), "credentials.json")
    if os.path.exists(path):
        try:
            with open(path, encoding="utf-8") as fh:
                doc = json.load(fh)
            if doc.get("client_id") and doc.get("client_secret"):
                return str(doc["client_id"]).strip(), str(doc["client_secret"]).strip()
        except ValueError:
            pass
    raise TossError("토스증권 키가 없어요. 시장 현황판과 같은 키를 stocklab/.env 에 넣으세요: "
                    "grep '^TOSS_CLIENT_' marketwatch/collector/.env >> stocklab/.env (채팅에 붙이지 마세요)")


def _transport(method, url, headers, body, timeout=20):
    req = urllib.request.Request(url, data=body, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, dict(r.headers), r.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        text = e.read().decode("utf-8", "replace") if e.fp else ""
        return e.code, dict(e.headers or {}), text
    except (urllib.error.URLError, OSError) as e:
        raise TossError("토스증권에 연결하지 못했어요: %s" % (getattr(e, "reason", e),))


class Client:
    def __init__(self, credentials=None, transport=None, sleep=time.sleep, clock=time.time, token_path=None):
        self._cred = credentials
        self.transport = transport or _transport
        self.sleep = sleep
        self.clock = clock
        self.token_path = token_path if token_path is not None else os.path.join(home_dir(), "token.json")
        self._token = None
        self._last = {}
        self.calls = 0

    def _throttle(self, group):
        gap = 1.0 / TPS.get(group, 4)
        now = self.clock()
        last = self._last.get(group)
        if last is not None and now - last < gap:
            self.sleep(gap - (now - last))
        self._last[group] = self.clock()

    def _token_value(self, fresh=False):
        if not fresh:
            if self._token and self._token["expires_at"] - self.clock() > TOKEN_MARGIN:
                return self._token["access_token"]
            if self.token_path and os.path.exists(self.token_path):
                try:
                    with open(self.token_path, encoding="utf-8") as fh:
                        tok = json.load(fh)
                    if tok.get("access_token") and float(tok.get("expires_at", 0)) - self.clock() > TOKEN_MARGIN:
                        self._token = tok
                        return tok["access_token"]
                except (ValueError, OSError):
                    pass
        cid, sec = self._cred or find_credentials()
        self._throttle("AUTH")
        body = urllib.parse.urlencode({"grant_type": "client_credentials", "client_id": cid, "client_secret": sec}).encode("ascii")
        status, _, text = self.transport("POST", BASE + "/oauth2/token",
                                         {"Content-Type": "application/x-www-form-urlencoded", "Accept": "application/json"}, body)
        self.calls += 1
        if status == 403:
            raise TossError("토스증권 토큰 발급이 막혔어요 (403). 허용 IP 에 노트북 공인 IP 가 있는지 확인하세요.", 403)
        if status != 200:
            raise TossError("토스증권 토큰 발급 실패 (HTTP %s)" % status, status)
        doc = json.loads(text)
        tok = {"access_token": doc["access_token"], "expires_at": self.clock() + float(doc.get("expires_in", 3600))}
        self._token = tok
        if self.token_path:
            try:
                os.makedirs(os.path.dirname(self.token_path), exist_ok=True)
                with open(self.token_path, "w", encoding="utf-8") as fh:
                    json.dump(tok, fh)
                os.chmod(self.token_path, 0o600)
            except OSError:
                pass
        return tok["access_token"]

    def get(self, path, params, group):
        q = urllib.parse.urlencode({k: v for k, v in (params or {}).items() if v is not None})
        url = BASE + path + ("?" + q if q else "")
        refreshed = False
        for attempt in range(MAX_RETRY + 1):
            self._throttle(group)
            status, hdrs, text = self.transport("GET", url, {"Authorization": "Bearer " + self._token_value(), "Accept": "application/json"}, None)
            self.calls += 1
            if status == 200:
                doc = json.loads(text) if text else None
                return doc["result"] if isinstance(doc, dict) and "result" in doc else doc
            if status == 401 and not refreshed:
                self._token = None
                self._token_value(fresh=True)
                refreshed = True
                continue
            if status == 429 and attempt < MAX_RETRY:
                try:
                    wait = float(hdrs.get("Retry-After") or hdrs.get("retry-after") or 0)
                except ValueError:
                    wait = 0
                self.sleep(wait if wait > 0 else 2 ** attempt)
                continue
            if status >= 500 and attempt < 2:
                self.sleep(1.0 + attempt)
                continue
            if status == 403:
                raise TossError("토스증권이 막았어요 (403). 허용 IP 에 노트북 공인 IP 가 있는지 확인하세요.", 403)
            raise TossError("토스증권 %s 응답 HTTP %s" % (path, status), status)
        raise TossError("토스증권 호출 한도 초과가 계속돼요 (%s). 잠시 뒤 다시 하세요." % path, 429)

    def list_stocks(self, market):
        """보통주 목록 [{code, name, market}]."""
        rows = self.get("/api/v1/stocks/all", {"market": market, "securityType": "STOCK", "commonShare": "true"}, "STOCK_ALL") or []
        out = []
        for r in rows:
            code = str(r.get("symbol") or "").strip()
            if len(code) == 6 and code.isdigit():
                out.append({"code": code, "name": r.get("name") or code, "market": r.get("market") or market})
        return out

    def daily(self, code, since):
        """since(YYYYMMDD) 이후 일봉 (수정주가), 오래된 것부터 [{date, open, high, low, close, volume, value}]."""
        rows, before = {}, None
        for _ in range(40):
            res = self.get("/api/v1/candles", {"symbol": code, "interval": "1d", "count": 200, "before": before, "adjusted": "true"},
                           "MARKET_DATA_CHART") or {}
            got = res.get("candles") or []
            oldest = None
            for k in got:
                bar = parse_candle(k)
                if not bar:
                    continue
                oldest = bar["date"] if oldest is None else min(oldest, bar["date"])
                if bar["date"] >= since:
                    rows[bar["date"]] = bar
            nxt = res.get("nextBefore")
            if not got or not nxt or oldest is None or oldest < since:
                break
            if before is not None and str(nxt) >= str(before):
                break
            before = nxt
        return [rows[d] for d in sorted(rows)]


def _num(x):
    try:
        v = float(x)
        return v if v == v else None
    except (TypeError, ValueError):
        return None


def parse_candle(k):
    ts = str(k.get("timestamp") or k.get("date") or "")
    date = ts[:10].replace("-", "")
    o, h, l, c = (_num(k.get(f)) for f in ("openPrice", "highPrice", "lowPrice", "closePrice"))
    if len(date) != 8 or not date.isdigit() or not (o and h and l and c):
        return None
    vol = _num(k.get("volume")) or 0.0
    value = None
    for f in ("tradingValue", "accTradePrice", "tradeAmount", "value", "amount"):
        value = _num(k.get(f))
        if value:
            break
    return {"date": date, "open": o, "high": h, "low": l, "close": c, "volume": vol, "value": value or c * vol}
