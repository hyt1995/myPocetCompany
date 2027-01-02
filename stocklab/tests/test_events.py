"""시장 전체 DART 공시 이력 + 하루봉 '공시 다음 날' 조건 (2027-01-02, 네트워크 없이)."""
from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from stocklab import collect, dailybt as bt, dailybt_run
from stocklab.db import connect, upsert_daily
from stocklab.sources import dart
from stocklab.tests.test_dailybt import days, series_from

EV = {"id": "ev", "name": "공시", "entry": {"all": [{"type": "event", "match": "자기주식취득결정", "days": 1}]},
      "exit": {"tp": 8, "sl": 6, "max_days": 3}, "universe": {"min_value": 1e9, "min_price": 1000},
      "portfolio": {"max_positions": 10, "max_new_per_day": 3}}


class EventConditionTests(unittest.TestCase):
    def test_check_spec(self):
        bt.check_spec(EV)
        for bad in ({"type": "event", "match": "", "days": 1}, {"type": "event", "match": "x", "days": 0}, {"type": "event", "match": "x"}):
            with self.assertRaises(bt.SpecError):
                bt.check_spec({**EV, "entry": {"all": [bad]}})
        self.assertTrue(bt.uses_events(EV))
        self.assertFalse(bt.uses_events({"entry": {"all": [{"type": "breakout", "n": 5}]}}))

    def test_hit_window_weekend_and_name(self):
        ds = days(30)  # 2022-01-03(월) 부터 평일
        bars = series_from([5000.0] * 30, ds)
        # 토요일(1/8) 공시 → 월요일(1/10 = 5번째) 신호, 신탁 계약은 이름이 달라 안 맞음
        cache = {"ev": [("20220108", "주요사항보고서(자기주식취득결정)"), ("20220112", "주요사항보고서(자기주식취득신탁계약체결결정)")]}
        hit = lambda i: bt.features(bars, i, EV["entry"]["all"][0], cache)[0]  # noqa: E731
        self.assertEqual(ds[5], "20220110")
        self.assertFalse(hit(4), "금요일엔 아직 없음")
        self.assertTrue(hit(5), "주말 공시는 다음 거래일 종가 신호")
        self.assertFalse(hit(6), "days=1 → 다음 날은 안 삼")
        self.assertFalse(hit(7), "신탁 계약 공시는 다른 이름")
        two = {"type": "event", "match": "자기주식취득결정", "days": 2}
        self.assertTrue(bt.features(bars, 6, two, cache)[0])
        self.assertFalse(bt.features(bars, 5, EV["entry"]["all"][0], {})[0], "공시 이력 없으면 안 삼")

    def test_run_buys_next_open_after_disclosure_day(self):
        ds = days(40)
        closes = [5000.0] * 20 + [5000.0 * (1.02 ** k) for k in range(1, 21)]
        s = {"000001": series_from(closes, ds), "000002": series_from([5000.0] * 40, ds)}
        events = {"000001": [(ds[20], "주요사항보고서(자기주식취득결정)")]}
        res = bt.run(EV, s, events=events)
        self.assertEqual(len(res["trades"]), 1)
        t = res["trades"][0]
        self.assertEqual((t["code"], t["signal_date"], t["entry_date"]), ("000001", ds[20], ds[21]))
        self.assertEqual(t["days"], 3)
        sig = bt.latest_signals(EV, s, events={"000002": [(ds[-1], "주요사항보고서(자기주식취득결정)")]})
        self.assertEqual([x["code"] for x in sig["top"]], ["000002"])
        self.assertEqual(bt.run(EV, s)["trades"], [], "events 없으면 거래 없음")


class FakeLister:
    def __init__(self, fail_at=None):
        self.calls = []
        self.fail_at = fail_at

    def __call__(self, ty, bgn, end):
        self.calls.append((ty, bgn, end))
        if self.fail_at and bgn == self.fail_at:
            raise dart.DartError("공시 조회 실패: 020 요청 제한 초과")
        return [
            {"rcept_no": "%s01" % bgn, "stock_code": "005930", "corp_name": "가", "corp_cls": "Y", "report_nm": "주요사항보고서(자기주식취득결정)", "rcept_dt": bgn},
            {"rcept_no": "%s02" % bgn, "stock_code": "005930", "corp_name": "가", "corp_cls": "Y", "report_nm": "[기재정정]주요사항보고서(자기주식취득결정)", "rcept_dt": bgn},
            {"rcept_no": "%s03" % bgn, "stock_code": "", "corp_name": "비상장", "corp_cls": "E", "report_nm": "주요사항보고서(유상증자결정)", "rcept_dt": bgn},
        ]


class CollectEventsTests(unittest.TestCase):
    def test_month_chunks(self):
        self.assertEqual(dart.month_chunks("20240115", "20240310"), [("20240101", "20240131"), ("20240201", "20240229"), ("20240301", "20240310")])

    def test_collect_skip_corrections_resume_and_stop_on_error(self):
        with tempfile.TemporaryDirectory() as d:
            conn = connect(Path(d) / "t.db")
            f = FakeLister()
            r = collect.collect_market_events(conn, 0.25, lister=f, today="20240415")
            self.assertEqual(r["error"], None)
            n_months = len(f.calls)
            self.assertGreaterEqual(n_months, 4)
            self.assertEqual(conn.execute("SELECT COUNT(*) n FROM market_events").fetchone()["n"], n_months, "정정·비상장 빼고 달마다 1개")
            # 다음 날 다시: 끝난 지 7일 넘은 달은 건너뛰고 이번 달만 다시
            f2 = FakeLister()
            collect.collect_market_events(conn, 0.25, lister=f2, today="20240416")
            self.assertEqual([c[1] for c in f2.calls], ["20240401"])
            # 한도 초과 → 멈추고 받은 데까지 둠 (실패로 안 끝남)
            conn2 = connect(Path(d) / "u.db")
            f3 = FakeLister(fail_at="20240201")
            r3 = collect.collect_market_events(conn2, 0.25, lister=f3, today="20240415")
            self.assertIn("020", r3["error"])
            self.assertEqual(conn2.execute("SELECT COUNT(*) n FROM market_events").fetchone()["n"], 1)
            conn.close()
            conn2.close()

    def test_no_key_skips(self):
        from stocklab import config
        old = config.DART_API_KEY
        config.DART_API_KEY = ""
        try:
            with tempfile.TemporaryDirectory() as d:
                conn = connect(Path(d) / "t.db")
                self.assertEqual(collect.collect_market_events(conn, 1)["skipped"], "no_key")
                conn.close()
        finally:
            config.DART_API_KEY = old


class BuildWithEventsTests(unittest.TestCase):
    def test_no_events_marks_no_data_and_events_used(self):
        with tempfile.TemporaryDirectory() as d:
            conn = connect(Path(d) / "t.db")
            ds = days(300)
            for code in ("000001", "000002"):
                conn.execute("INSERT INTO stocks VALUES (?, ?, 'c')", (code, "종목" + code))
                upsert_daily(conn, code, series_from([5000.0 + i for i in range(300)], ds))
            conn.commit()
            f = Path(d) / "ev.json"
            f.write_text(json.dumps(EV), encoding="utf-8")
            out = Path(d) / "report"
            doc = dailybt_run.build(conn, out, [str(f)])
            self.assertEqual(doc["results"]["ev"]["verdict"]["verdict"], "자료 없음")
            self.assertIn("DART_API_KEY", doc["results"]["ev"]["verdict"]["why"])
            conn.execute("INSERT INTO market_events VALUES ('r1','000001','가','Y','주요사항보고서(자기주식취득결정)',?, 'B')", (ds[100],))
            conn.execute("INSERT INTO market_events VALUES ('r2','000002','나','K','주요사항보고서(자기주식취득결정)',?, 'B')", (ds[-1],))
            conn.commit()
            doc = dailybt_run.build(conn, out, [str(f)])
            self.assertEqual(doc["results"]["ev"]["n"], 1)
            sig = json.loads((out / "dailybt_signals.json").read_text(encoding="utf-8"))
            self.assertEqual([t["code"] for t in sig["specs"]["ev"]["top"]], ["000002"])
            conn.close()


if __name__ == "__main__":
    unittest.main()
