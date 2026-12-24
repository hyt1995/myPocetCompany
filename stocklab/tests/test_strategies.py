"""직원 규칙 과거 시험 (stocklab/strategies.py, backtest.py). python3 -m unittest discover -s stocklab/tests -t ."""
from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from stocklab import backtest, strategies as st
from stocklab.db import connect, upsert_daily, upsert_minutes

D0, D1, D2 = "20260105", "20260106", "20260107"


def day_bar(date, close, value, high=None, low=None, open_=None):
    return {"date": date, "open": open_ or close, "high": high or close, "low": low or close, "close": close, "volume": 1, "value": value}


def mins(date, path, vol=None):
    """path = [(HHMM, price)] → 그 사이는 앞 가격으로 1분봉을 채운다 (09:00~15:19)."""
    out, cur, j = [], path[0][1], 0
    h, m = 9, 0
    while (h, m) < (15, 20):
        t = "%02d%02d" % (h, m)
        while j < len(path) and path[j][0] <= t:
            cur = path[j][1]
            j += 1
        v = vol(t) if vol else 100
        out.append({"ts": date + t, "open": cur, "high": cur, "low": cur, "close": cur, "volume": v})
        m += 1
        if m == 60:
            h, m = h + 1, 0
    return out


class StrategyTests(unittest.TestCase):
    def setUp(self):
        # 테마 '우주': 대장 L(전날 거래대금 1위), 수혜 F1(덜 오름), F2(이미 많이 오름)
        self.themes = {"우주": ["L", "F1", "F2"]}
        self.daily = {
            "L": {D0: day_bar(D0, 100, 9e9), D1: day_bar(D1, 100, 9e9), D2: day_bar(D2, 108, 9e9, high=108)},
            "F1": {D0: day_bar(D0, 50, 1e9), D1: day_bar(D1, 50, 1e9), D2: day_bar(D2, 52, 1e9, high=52)},
            "F2": {D0: day_bar(D0, 20, 1e9), D1: day_bar(D1, 20, 1e9), D2: day_bar(D2, 22, 1e9, high=22)},
        }
        self.m = {
            ("L", D2): mins(D2, [("0900", 100), ("0915", 103), ("0920", 106), ("0935", 108)]),
            ("F1", D2): mins(D2, [("0900", 50), ("0930", 50.5), ("1000", 52.2)]),  # 09:25 에 +0% → 사서 +4% 목표 도달
            ("F2", D2): mins(D2, [("0900", 21.5), ("0905", 22)]),  # +10% → 너무 오름
        }

    def run_(self):
        return st.run(self.themes, self.daily, lambda c, d: self.m.get((c, d), []), lambda c, d: (c, d) in self.m)

    def test_follower_after_leader_rises(self):
        r = self.run_()
        a = r["follow_a"]["trades"]
        self.assertEqual([(t["code"], t["entry_ts"]) for t in a], [("F1", D2 + "0925")], "대장이 09:20 에 +6% → 09:25 판단(09:24 종가 기준)에 F1 +0% 를 다음 분봉에 삼")
        self.assertEqual(a[0]["leader"], "L")
        self.assertEqual(a[0]["exit_reason"], "목표")
        self.assertAlmostEqual(a[0]["net_pct"], 4.4 - st.COST, places=2)  # 10:00 시가 52.2 가 목표 52 를 넘어서 시작 → 그 시가에 팖
        self.assertEqual(r["follow_b"]["trades"], [], "대장 +10% 에 안 닿음")
        self.assertEqual(r["follow_a"]["days"], 1)

    def test_leader_follow_and_chase(self):
        r = self.run_()
        lf = r["leader_follow"]["trades"]
        self.assertEqual([(t["code"], t["entry_ts"]) for t in lf], [("L", D2 + "0925")], "09:25 판단 때 대장 +6% (5~8% 구간)")
        self.assertIn("F2", [t["code"] for t in r["theme_chase"]["trades"]])

    def test_no_leader_minutes_no_follower_test(self):
        del self.m[("L", D2)]
        r = self.run_()
        self.assertEqual(r["follow_a"]["days"], 0, "대장 분봉이 없으면 수혜주 규칙은 그날 시험 안 함")

    def test_surge_needs_volume(self):
        r = self.run_()
        self.assertEqual(r["follow_c"]["trades"], [], "거래량이 고르면 C 는 안 삼")
        self.m[("F1", D2)] = mins(D2, [("0900", 50), ("0930", 50.5), ("1000", 52.2)], vol=lambda t: 1000 if "0920" <= t < "0925" else 100)
        r = self.run_()
        self.assertEqual([t["entry_ts"] for t in r["follow_c"]["trades"]], [D2 + "0925"])
        self.assertGreaterEqual(r["follow_c"]["trades"][0]["volume_x"], 3)

    def test_wide_stop_twin(self):
        # F1 이 산 뒤 -3% 까지 빠졌다가 +5% 로 오름: 기본(-2.5%)은 손절, 넓은 손절(-5%)은 버팀
        self.m[("F1", D2)] = mins(D2, [("0900", 50), ("0926", 48.5), ("1000", 52.5), ("1100", 54.1)])
        r = self.run_()
        self.assertEqual(r["follow_a"]["trades"][0]["exit_reason"], "손절")
        w = r["follow_a_wide"]["trades"][0]
        self.assertEqual(w["exit_reason"], "목표")
        self.assertAlmostEqual(w["net_pct"], 8.2 - st.COST, places=2)  # 11:00 시가 54.1 이 목표 54 를 넘어서 시작

    def test_summary_and_verdict(self):
        tr = [{"date": "2026%04d" % i, "entry_ts": "x", "net_pct": x} for i, x in enumerate([1, -1, 2, 2])]
        s = st.summarize(tr)
        self.assertEqual(s["n"], 4)
        self.assertAlmostEqual(s["net_mean"], 1.0)
        self.assertAlmostEqual(s["first_half"], 0.0)
        self.assertAlmostEqual(s["max_dd"], -1.0)
        self.assertEqual(st.verdict(s)["verdict"], "보류")
        self.assertEqual(st.verdict(st.summarize([]))["verdict"], "자료 없음")

    def test_backtest_files(self):
        with tempfile.TemporaryDirectory() as d:
            conn = connect(Path(d) / "t.db")
            conn.execute("INSERT INTO stocks VALUES ('000001','대장','c1'),('000002','수혜','c2')")
            conn.execute("INSERT INTO themes VALUES ('우주','000001'),('우주','000002')")
            for code, src in (("000001", "L"), ("000002", "F1")):
                upsert_daily(conn, code, list(self.daily[src].values()))
                upsert_minutes(conn, code, self.m[(src, D2)])
            conn.commit()
            doc = backtest.build(conn, Path(d) / "report")
            self.assertEqual(doc["strategies"]["follow_a"]["n"], 1)
            js = json.loads((Path(d) / "report" / "strategies_summary.json").read_text(encoding="utf-8"))
            self.assertEqual(js["strategies"]["leader_follow"]["n"], 1)
            md = (Path(d) / "report" / "strategies.md").read_text(encoding="utf-8")
            self.assertIn("수혜주 A (대장 +5%)", md)
            conn.close()


if __name__ == "__main__":
    unittest.main()
