"""kr_snapshot.py 시험 (네트워크 없이 가짜 토스 응답). 실행: python3 -m unittest marketwatch/collector/py/test_kr_snapshot.py"""

import io
import json
import os
import sys
import tempfile
import unittest
from contextlib import redirect_stdout

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import kr_snapshot  # noqa: E402


def rank(symbol, last, base, amount, rank_no):
    return {"rank": rank_no, "symbol": symbol, "currency": "KRW",
            "price": {"lastPrice": str(last), "basePrice": str(base), "changeRate": "0"},
            "tradingVolume": "1000", "tradingAmount": str(amount)}


def fake_transport(method, url, headers, body, timeout=20):
    if url.endswith("/oauth2/token"):
        return 200, {}, json.dumps({"access_token": "t", "expires_in": 3600})
    path = url.split("openapi.tossinvest.com", 1)[1].split("?")[0]
    q = url.split("?", 1)[1] if "?" in url else ""
    if path.endswith("/candles") and "market-indicators" in path:
        if "before=" in q:
            res = {"candles": [{"timestamp": "2026-12-11T15:30:00+09:00", "closePrice": "2500"}]}
        else:
            res = {"candles": [{"timestamp": "2026-12-12T15:30:00+09:00", "closePrice": "2525", "openPrice": "2520"},
                               {"timestamp": "2026-12-12T09:00:00+09:00", "closePrice": "2510", "openPrice": "2505"}]}
    elif path.endswith("/investor-trading"):
        res = {"records": [{"date": "2026-12-12", "foreigner": {"buyAmount": "300", "sellAmount": "100"},
                            "institution": {"buyAmount": "50", "sellAmount": "80"},
                            "individual": {"buyAmount": "10", "sellAmount": "10"}}]}
    elif path == "/api/v1/rankings":
        if "TOP_GAINERS" in q:
            res = {"rankings": [rank("111111", 1300, 1000, 5e9, 1), rank("222222", 1100, 1000, 1e9, 2)]}
        elif "TOP_LOSERS" in q:
            res = {"rankings": [rank("333333", 900, 1000, 1e9, 1)]}
        else:
            res = {"rankedAt": "2026-12-12T10:00:00+09:00",
                   "rankings": [rank("111111", 1300, 1000, 5e9, 1), rank("444444", 2000, 2000, 4e9, 2)]}
    elif path == "/api/v1/stocks":
        res = [{"symbol": s, "name": "종목" + s[:1], "market": "KOSDAQ", "status": "NORMAL"}
               for s in ("111111", "222222", "333333", "444444")]
    elif "/warnings" in path:
        res = [{"name": "투자주의"}]
    elif path.startswith("/api/v1/market-calendar"):
        day = kr_snapshot.krx.kst_now().date().isoformat()
        res = {"today": {"date": day, "integrated": {"regularMarket": {
            "startTime": day + "T09:00:00+09:00", "endTime": day + "T15:30:00+09:00"}}}}
    else:
        return 404, {}, json.dumps({"error": {"code": "not-found", "message": path}})
    return 200, {}, json.dumps({"result": res})


class SnapshotTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.env = dict(os.environ)
        os.environ["HOME"] = self.tmp
        os.environ["TOSS_CLIENT_ID"] = "id"
        os.environ["TOSS_CLIENT_SECRET"] = "secret"
        for k in ("DART_API_KEY", "KRX_API_KEY"):
            os.environ.pop(k, None)
        self.orig = kr_snapshot.toss._urllib_transport
        kr_snapshot.toss._urllib_transport = fake_transport
        self.cwd = os.getcwd()

    def tearDown(self):
        kr_snapshot.toss._urllib_transport = self.orig
        os.environ.clear()
        os.environ.update(self.env)
        os.chdir(self.cwd)

    def run_main(self, *extra):
        buf = io.StringIO()
        with redirect_stdout(buf):
            kr_snapshot.main(["--top", "10", "--data-dir", os.path.join(self.tmp, "data")] + list(extra))
        return json.loads(buf.getvalue())

    def test_fast_skips_dart_krx(self):
        os.environ["DART_API_KEY"] = "x"  # 키가 있어도 빠른 갱신은 공시·KRX 를 부르지 않는다
        os.environ["KRX_API_KEY"] = "y"
        d = self.run_main("--fast")
        self.assertEqual(d["mode"], "fast")
        self.assertIsNone(d["dart"])
        self.assertIsNone(d["krx"])
        self.assertNotIn("dart", d["keys"])
        self.assertEqual(d["errors"], [])
        self.assertEqual(d["rankings"]["gainers"][0]["symbol"], "111111")
        self.assertEqual(d["warnings"], {"111111": ["투자주의"]})

    def test_toss_parts(self):
        d = self.run_main()
        self.assertTrue(d["keys"]["toss"])
        self.assertFalse(d["keys"]["dart"])
        self.assertIsNone(d["dart"])
        self.assertEqual(d["errors"], [])
        kospi = d["indices"][0]
        self.assertEqual(kospi["symbol"], "KOSPI")
        self.assertEqual(kospi["prevClose"], 2500.0)
        self.assertEqual(kospi["changePct"], 1.0)
        self.assertEqual(d["investors"]["KOSPI"][0]["foreignerNet"], 200.0)
        self.assertEqual(d["investors"]["KOSPI"][0]["institutionNet"], -30.0)
        g = d["rankings"]["gainers"][0]
        self.assertEqual(g["symbol"], "111111")
        self.assertEqual(g["changePct"], 30.0)
        self.assertEqual(g["name"], "종목1")
        self.assertEqual(d["warnings"], {"111111": ["투자주의"]})
        self.assertTrue(d["calendar"]["open"])
        self.assertEqual(d["mode"], "full")


if __name__ == "__main__":
    unittest.main()
