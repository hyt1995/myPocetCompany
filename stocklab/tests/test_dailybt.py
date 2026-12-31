"""하루봉 과거 시험기 (stocklab/dailybt.py, dailybt_run.py)."""
from __future__ import annotations

import datetime
import json
import random
import tempfile
import unittest
from pathlib import Path

from stocklab import dailybt as bt
from stocklab import dailybt_run
from stocklab.db import connect, upsert_daily


def days(n, start=datetime.date(2022, 1, 3)):
    out, d = [], start
    while len(out) < n:
        if d.weekday() < 5:
            out.append(d.strftime("%Y%m%d"))
        d += datetime.timedelta(days=1)
    return out


def series_from(closes, ds, value=5e9, hi=0.01, lo=0.01):
    bars, prev = [], closes[0]
    for d, c in zip(ds, closes):
        o = prev
        bars.append({"date": d, "open": o, "high": max(o, c) * (1 + hi), "low": min(o, c) * (1 - lo), "close": c, "volume": 1, "value": value})
        prev = c
    return bars


SPEC = {"id": "t", "name": "시험", "entry": {"all": [{"type": "breakout", "n": 5}]}, "exit": {"tp": 5, "sl": 5, "max_days": 3},
        "universe": {"min_value": 1e9, "min_price": 1000}, "portfolio": {"max_positions": 5, "max_new_per_day": 5}}


class SpecTests(unittest.TestCase):
    def test_strict(self):
        with self.assertRaises(bt.SpecError):
            bt.check_spec({**SPEC, "oops": 1})
        with self.assertRaises(bt.SpecError):
            bt.check_spec({**SPEC, "entry": {"all": [{"type": "magic"}]}})
        with self.assertRaises(bt.SpecError):
            bt.check_spec({**SPEC, "entry": {"all": [{"type": "breakout", "n": 5, "x": 1}]}})
        with self.assertRaises(bt.SpecError):
            bt.check_spec({**SPEC, "exit": {"tp": 5}})
        for f in sorted(dailybt_run.SPEC_DIR.glob("*.json")):
            bt.check_spec(json.loads(f.read_text(encoding="utf-8")))


class EngineTests(unittest.TestCase):
    def test_max_day_ret_lottery_filter(self):
        ds = days(30)
        closes = [1000.0] * 30
        closes[10] = 1150.0  # 10번째 날 하루 +15%
        for k in range(11, 30):
            closes[k] = 1150.0
        bars = series_from(closes, ds)
        cond = {"type": "max_day_ret", "n": 5, "max": 10}
        self.assertEqual(bt.features(bars, 3, cond, {})[0], False, "n일이 안 되면 신호 없음")
        ok, m = bt.features(bars, 9, cond, {})
        self.assertTrue(ok)
        self.assertAlmostEqual(m, 0.0)
        cache = {}
        ok, m = bt.features(bars, 12, cond, cache)
        self.assertFalse(ok, "최근 5일 안에 +15% 날이 있으면 빼기")
        self.assertAlmostEqual(m, 15.0)
        self.assertTrue(bt.features(bars, 15, cond, cache)[0], "+15% 날이 5일 창 밖으로 나가면 다시 됨")
        self.assertFalse(bt.features(bars, 14, cond, cache)[0], "오늘 포함 5일 (10~14번째 날)")

    def test_volume_low_quiet_day(self):
        ds = days(30)
        bars = series_from([1000.0] * 30, ds, value=5e9)
        bars[25]["value"] = 2e9  # 어제까지 20일 평균의 0.4배
        cond = {"type": "volume_low", "n": 20, "lte": 0.6}
        self.assertFalse(bt.features(bars, 10, cond, {})[0], "n일이 안 되면 신호 없음")
        cache = {}
        ok, v = bt.features(bars, 25, cond, cache)
        self.assertTrue(ok)
        self.assertAlmostEqual(v, 0.4)
        self.assertFalse(bt.features(bars, 24, cond, cache)[0], "평소 거래대금이면 아님")
        ok, v = bt.features(bars, 26, cond, cache)
        self.assertFalse(ok, "오늘은 평소대로")
        self.assertAlmostEqual(v, 5e9 / ((19 * 5e9 + 2e9) / 20))

    def test_latest_signals_last_day_only(self):
        ds = days(12)
        up = [1000] * 11 + [1100]  # 마지막 날 종가가 5일 고가 돌파
        flat = [1000] * 12
        old = [1000] * 6 + [1100] * 5  # 하루 전에 끝난 종목 (오늘 거래 없음)
        s = {"A": series_from(up, ds), "B": series_from(flat, ds), "C": series_from(old + [1200], ds[:11] + ["x"])[:11]}
        sig = bt.latest_signals(SPEC, s)
        self.assertEqual(sig["date"], ds[-1])
        self.assertEqual([t["code"] for t in sig["top"]], ["A"])
        self.assertEqual(sig["n"], 1)
        self.assertEqual(sig["buy_per_day"], 5)
        self.assertEqual(sig["top"][0]["close"], 1100)

    def test_no_lookahead_buys_next_open(self):
        ds = days(12)
        closes = [1000] * 6 + [1100, 1150, 1200, 1210, 1220, 1230]  # 7번째 날(i=6) 종가가 5일 고가 돌파
        s = {"A": series_from(closes, ds)}
        res = bt.run(SPEC, s)
        t = res["trades"][0]
        self.assertEqual(t["signal_date"], ds[6])
        self.assertEqual(t["entry_date"], ds[7], "신호 다음 날 시가에 삼")
        self.assertEqual(t["entry"], 1100, "다음 날 시가 = 전날 종가로 만든 봉")
        self.assertAlmostEqual(t["net_pct"], t["ret_pct"] - bt.COST)

    def test_stop_before_target_same_day(self):
        ds = days(4)
        bars = [{"date": ds[0], "open": 100, "high": 100, "low": 100, "close": 100, "value": 5e9},
                {"date": ds[1], "open": 100, "high": 110, "low": 90, "close": 100, "value": 5e9}]
        k, px, why = bt.exit_trade(bt.check_spec(SPEC), bars + [{"date": ds[2], "open": 100, "high": 100, "low": 100, "close": 100, "value": 5e9}] * 2, 1, {})
        self.assertEqual((px, why), (95.0, "손절"), "한 봉에서 둘 다 닿으면 손절 먼저")

    def test_unfinished_trade_dropped(self):
        ds = days(8)
        closes = [1000] * 6 + [1100, 1100]
        res = bt.run(SPEC, {"A": series_from(closes, ds, hi=0, lo=0)})
        self.assertEqual(res["trades"], [], "시험 끝까지 안 끝난 거래는 안 셈")

    def test_portfolio_limits_and_rank_order(self):
        ds = days(12)
        s = {c: series_from([1000] * 6 + [1000 + k * 50] + [1300] * 5, ds, value=5e9 + k) for k, c in enumerate("ABCD", 1)}
        spec = {**SPEC, "portfolio": {"max_positions": 2, "max_new_per_day": 2}, "rank": {"by": "value", "order": "desc"}}
        res = bt.run(spec, s)
        self.assertEqual(sorted({t["code"] for t in res["trades"] if t["signal_date"] == ds[6]}), ["C", "D"], "거래대금 큰 2개만")
        spec["rank"]["order"] = "asc"
        res = bt.run(spec, s)
        self.assertEqual(sorted({t["code"] for t in res["trades"] if t["signal_date"] == ds[6]}), ["A", "B"])

    def test_summary_verdict_and_luck(self):
        rnd = random.Random(1)
        ds = days(900)
        s = {}
        for k in range(30):
            c, closes = 1000.0, []
            for _ in ds:
                c *= 1 + rnd.gauss(0.0004, 0.02)
                closes.append(c)
            s["S%02d" % k] = series_from(closes, ds)
        spec = {**SPEC, "entry": {"all": [{"type": "breakout", "n": 20}]}, "exit": {"tp": 8, "sl": 5, "max_days": 10}}
        res = bt.run(spec, s)
        sm = bt.summarize(res, s, n_tests=1)
        self.assertGreater(sm["n"], 50)
        self.assertIn(sm["verdict"]["verdict"], ("통과", "탈락", "보류"))
        self.assertEqual(len(res["control"]), sm["n"], "거래마다 대조군 하나")
        self.assertIsNotNone(sm["buy_hold"])
        self.assertFalse(sm["survivorship_free"])
        self.assertGreater(bt.t_needed(20), bt.t_needed(1), "시험이 많을수록 기준이 높아짐")
        self.assertIsNotNone(sm["money_x"])
        fake = dict(sm, n=150, net_mean=0.5, first_half=0.4, second_half=0.6, control_mean=0.1, t=2.5, t_needed=bt.t_needed(1), money_x=1.8, hold_x=1.3)
        self.assertEqual(bt.verdict(fake)["verdict"], "통과")
        self.assertEqual(bt.verdict(dict(fake, money_x=1.2))["verdict"], "탈락", "그냥 보유를 못 이김")
        self.assertEqual(bt.verdict(dict(fake, t_needed=bt.t_needed(50)))["verdict"], "탈락", "운 보정")
        self.assertEqual(bt.verdict(dict(fake, control_mean=0.9))["verdict"], "탈락", "대조군보다 못함")
        self.assertEqual(bt.verdict(dict(fake, n=40))["verdict"], "보류")

    def test_bear_days(self):
        ds = days(300)
        down = [1000 * (0.997 ** i) for i in range(300)]
        bear = bt.market_bear_days({"A": series_from(down, ds)})
        self.assertIn(ds[-1], bear)
        self.assertNotIn(ds[50], bear, "120일 전에는 판단 안 함")


class RunTests(unittest.TestCase):
    def test_build_files_and_test_count(self):
        with tempfile.TemporaryDirectory() as d:
            conn = connect(Path(d) / "t.db")
            ds = days(400)
            rnd = random.Random(3)
            for k in range(5):
                code = "00000%d" % k
                conn.execute("INSERT INTO stocks VALUES (?, ?, 'c')", (code, "종목%d" % k))
                c, closes = 5000.0, []
                for _ in ds:
                    c *= 1 + rnd.gauss(0.0005, 0.025)
                    closes.append(c)
                upsert_daily(conn, code, series_from(closes, ds))
            conn.commit()
            spec_f = Path(d) / "s.json"
            spec_f.write_text(json.dumps({**SPEC, "entry": {"all": [{"type": "breakout", "n": 20}]}}), encoding="utf-8")
            out = Path(d) / "report"
            doc = dailybt_run.build(conn, out, [str(spec_f)])
            self.assertEqual(doc["n_tests"], 1)
            self.assertIn("상장 폐지 종목 빠짐", (out / "dailybt.md").read_text(encoding="utf-8"))
            sig = json.loads((out / "dailybt_signals.json").read_text(encoding="utf-8"))
            self.assertEqual(sig["date"], ds[-1])
            self.assertIn("t", sig["specs"])
            self.assertIn(sig["specs"]["t"]["verdict"], ("통과", "보류", "탈락", "자료 없음"))
            doc = dailybt_run.build(conn, out, [str(spec_f)])
            self.assertEqual(doc["n_tests"], 1, "같은 규칙표는 다시 세지 않음")
            spec_f.write_text(json.dumps({**SPEC, "entry": {"all": [{"type": "breakout", "n": 30}]}}), encoding="utf-8")
            self.assertEqual(dailybt_run.build(conn, out, [str(spec_f)])["n_tests"], 2)
            conn.close()


if __name__ == "__main__":
    unittest.main()
