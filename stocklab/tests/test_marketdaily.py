"""토스 전 종목 일봉 수집 (네트워크 없이 가짜 응답) + 하루봉 과거 시험이 전 종목 표를 쓰는지."""
from __future__ import annotations

import datetime
import json
import tempfile
import unittest
import urllib.parse
from pathlib import Path

from stocklab import collect, dailybt_run
from stocklab.db import connect
from stocklab.sources import toss


def trading_days(n, end=None):
    d = end or datetime.date.today()
    out = []
    while len(out) < n:
        if d.weekday() < 5:
            out.append(d)
        d -= datetime.timedelta(days=1)
    return out  # 최신 먼저 (토스처럼)


class FakeToss:
    """토스 응답 흉내: 토큰, 종목 목록, 일봉(최신순, 200개씩, nextBefore)."""

    def __init__(self, days=600, codes=("005930", "000660"), expire_once=False):
        self.days = trading_days(days)
        self.codes = codes
        self.calls = []
        self.expire_once = expire_once
        self.tokens = 0

    def __call__(self, method, url, headers, body):
        self.calls.append((method, url))
        if url.endswith("/oauth2/token"):
            self.tokens += 1
            return 200, {}, json.dumps({"access_token": "t%d" % self.tokens, "expires_in": 3600})
        if self.expire_once and headers.get("Authorization") == "Bearer t1":
            return 401, {}, "{}"
        q = dict(urllib.parse.parse_qsl(urllib.parse.urlparse(url).query))
        if "/stocks/all" in url:
            rows = [{"symbol": c, "name": "종목" + c, "market": q["market"]} for c in self.codes] if q["market"] == "KOSPI" else [{"symbol": "Q12345", "name": "이상"}]
            return 200, {}, json.dumps({"result": rows})
        before = q.get("before")  # 토스처럼 과거로 가는 커서 (가장 오래된 봉 시각)
        start = 0 if not before else next((i for i, d in enumerate(self.days) if d.isoformat() < before[:10]), len(self.days))
        page = self.days[start:start + int(q["count"])]
        candles = [{"timestamp": d.isoformat() + "T00:00:00+09:00", "openPrice": 100 + i, "highPrice": 105 + i, "lowPrice": 95 + i,
                    "closePrice": 101 + i, "volume": 1000} for i, d in enumerate(page)]
        nxt = page[-1].isoformat() + "T00:00:00+09:00" if page and start + len(page) < len(self.days) else None
        return 200, {}, json.dumps({"result": {"candles": candles, "nextBefore": nxt}})


def client(fake, d):
    return toss.Client(credentials=("id", "sec"), transport=fake, sleep=lambda s: None, token_path=str(Path(d) / "token.json"))


class TossTests(unittest.TestCase):
    def test_daily_pages_until_since_oldest_first(self):
        with tempfile.TemporaryDirectory() as d:
            fake = FakeToss(days=600)
            since = fake.days[449].strftime("%Y%m%d")
            rows = client(fake, d).daily("005930", since)
            self.assertEqual(len(rows), 450)
            self.assertEqual(rows[0]["date"], since)
            self.assertLess(rows[0]["date"], rows[-1]["date"])
            self.assertEqual(rows[-1]["value"], rows[-1]["close"] * 1000, "거래대금이 없으면 종가×거래량")
            pages = [u for m, u in fake.calls if "/candles" in u]
            self.assertEqual(len(pages), 3, "450개 = 200·200·50 → 3쪽에서 멈춤 (600개 다 받지 않음)")

    def test_401_refreshes_token_once(self):
        with tempfile.TemporaryDirectory() as d:
            fake = FakeToss(days=10, expire_once=True)
            rows = client(fake, d).daily("005930", "19000101")
            self.assertEqual(len(rows), 10)
            self.assertEqual(fake.tokens, 2)

    def test_list_stocks_keeps_six_digit_codes(self):
        with tempfile.TemporaryDirectory() as d:
            c = client(FakeToss(), d)
            self.assertEqual([s["code"] for s in c.list_stocks("KOSPI")], ["005930", "000660"])
            self.assertEqual(c.list_stocks("KOSDAQ"), [])

    def test_no_credentials_message_does_not_leak(self):
        with self.assertRaises(toss.TossError) as e:
            toss.find_credentials(env={})
        self.assertIn("grep '^TOSS_CLIENT_'", str(e.exception))


class CollectTests(unittest.TestCase):
    def test_collect_then_resume_only_recent_and_dailybt_uses_it(self):
        with tempfile.TemporaryDirectory() as d:
            conn = connect(Path(d) / "t.db")
            fake = FakeToss(days=600)
            r = collect.collect_market_daily(conn, client(fake, d), years=2)
            self.assertEqual(r["stocks"], 2)
            n = conn.execute("SELECT COUNT(*) c FROM market_daily WHERE code='005930'").fetchone()["c"]
            self.assertGreater(n, 450)
            self.assertEqual(conn.execute("SELECT COUNT(*) c FROM daily").fetchone()["c"], 0, "테마 일봉 표는 안 건드림")
            before = len([u for m, u in fake.calls if "/candles" in u])
            collect.collect_market_daily(conn, client(fake, d), years=2)
            again = len([u for m, u in fake.calls if "/candles" in u]) - before
            self.assertEqual(again, 2, "이어받기: 종목당 최근 1쪽만")
            self.assertEqual(dailybt_run.data_source(conn), "market_daily")
            series = dailybt_run.load_series(conn)
            self.assertEqual(set(series), {"005930", "000660"})
            b = series["005930"][-1]
            self.assertEqual(b["close"], b.close)
            self.assertEqual(b.get("value"), b.value)
            out = Path(d) / "report"
            doc = dailybt_run.build(conn, out)
            self.assertEqual(doc["source"], "market_daily")
            self.assertIn("코스피·코스닥 보통주 전부", (out / "dailybt.md").read_text(encoding="utf-8"))
            conn.close()


if __name__ == "__main__":
    unittest.main()
