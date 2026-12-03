"""인터넷 없이 돌아가는 테스트.  python3 -m unittest discover -s research/tests -t ."""
from __future__ import annotations

import io
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest import mock

from research import collect, events as ev, report
from research.classify import AFTER_RISE, classify_disclosure, classify_news, is_catalyst
from research.db import connect, insert_news, upsert_daily, upsert_minutes
from research.sources import bigkinds, kis as kis_mod, naver


def bar(date, close, prev_close=None, high=None, value=1e9, open_=None):
    return {"date": date, "open": open_ or prev_close or close, "high": high or close, "low": close,
            "close": close, "volume": value / close, "value": value}


class EventTests(unittest.TestCase):
    def test_leader_is_top_value_and_first_event_only(self):
        a = {d: bar(d, c, value=v) for d, c, v in [("20260101", 100, 1e9), ("20260102", 108, 9e9), ("20260105", 115, 9e9),
                                                    ("20260106", 116, 1e9), ("20260107", 117, 1e9), ("20260108", 118, 1e9),
                                                    ("20260109", 119, 1e9), ("20260112", 120, 1e9), ("20260113", 120, 1e9),
                                                    ("20260114", 130, 9e9)]}
        b = {d: bar(d, 50, value=2e9) for d in a}
        b["20260102"] = bar("20260102", 60, value=2e9)  # +20% 지만 거래대금은 a 가 1위
        found = ev.find_events({"A": a, "B": b}, threshold=5, gap=5)
        self.assertEqual([(e["date"], e["code"]) for e in found], [("20260102", "A"), ("20260114", "A")])
        self.assertAlmostEqual(found[0]["high_pct"], 8.0)

    def test_consecutive_run_counts_once(self):
        rows = {}
        price = 100
        for i, d in enumerate(["20260101", "20260102", "20260105", "20260106", "20260107"]):
            rows[d] = bar(d, price)
            price *= 1.06 if i else 1
        found = ev.find_events({"A": rows}, 5, 5)
        self.assertEqual(len(found), 1)

    def test_first_cross_and_lag(self):
        mins = [{"ts": "20260102" + t, "high": h} for t, h in [("0900", 101), ("0901", 102), ("0935", 105.5), ("0936", 106)]]
        self.assertEqual(ev.first_cross(mins, 100, 5), "202601020935")
        self.assertEqual(ev.lag_case("20260102", "202601020920", "202601020935"), {"case": "intraday_news", "lag_min": 15.0})
        self.assertEqual(ev.lag_case("20260102", "202601020700", "202601020935")["case"], "premarket_news")
        self.assertEqual(ev.lag_case("20260102", None, "202601020935")["case"], "price_first")
        self.assertEqual(ev.lag_case("20260102", "202601011800", "202601020900")["case"], "gap_open")

    def test_follower_stats(self):
        dates = ["20260101", "20260102", "20260105", "20260106"]
        rows = {"20260101": bar("20260101", 100), "20260102": bar("20260102", 102, value=4e9),
                "20260105": bar("20260105", 110, high=111, open_=104), "20260106": bar("20260106", 99)}
        st = ev.follower_stats(rows, dates, "20260102", horizon=5, threshold=5)
        self.assertAlmostEqual(st["ret_d0"], 2.0)
        self.assertAlmostEqual(st["hold_1"], (110 / 102 - 1) * 100)
        self.assertAlmostEqual(st["nextopen_1"], (110 / 104 - 1) * 100)
        self.assertEqual(st["first_hit_day"], 1)
        self.assertAlmostEqual(st["value_ratio"], 4.0)


class ClassifyTests(unittest.TestCase):
    def test_news(self):
        self.assertEqual(classify_news("[특징주] 로봇株 급등…휴머노이드 기대"), AFTER_RISE)
        self.assertEqual(classify_news("A사, 500억 규모 공급계약 체결"), "공시·계약")
        self.assertEqual(classify_news("정부, 로봇 산업 육성 예산 2배로"), "정책·정부")
        self.assertEqual(classify_news("엔비디아 GTC서 휴머노이드 공개"), "해외 이벤트")
        self.assertFalse(is_catalyst(AFTER_RISE))

    def test_disclosure(self):
        self.assertEqual(classify_disclosure("단일판매ㆍ공급계약체결"), "공시·계약")
        self.assertEqual(classify_disclosure("연결재무제표기준영업(잠정)실적(공정공시)"), "실적")
        self.assertEqual(classify_disclosure("분기보고서 (2026.09)"), "정기보고서")


def make_xlsx(rows):
    shared, idx = [], {}

    def s(v):
        if v not in idx:
            idx[v] = len(shared)
            shared.append(v)
        return idx[v]

    cols = "ABCDEFGHIJ"
    sheet_rows = []
    for r, row in enumerate(rows, 1):
        cells = "".join(f'<c r="{cols[c]}{r}" t="s"><v>{s(v)}</v></c>' for c, v in enumerate(row))
        sheet_rows.append(f'<row r="{r}">{cells}</row>')
    ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("xl/sharedStrings.xml", f"<sst {ns}>" + "".join(f"<si><t>{v}</t></si>" for v in shared) + "</sst>")
        zf.writestr("xl/worksheets/sheet1.xml", f"<worksheet {ns}><sheetData>{''.join(sheet_rows)}</sheetData></worksheet>")
    return buf.getvalue()


class SourceTests(unittest.TestCase):
    def test_bigkinds(self):
        data = make_xlsx([["뉴스 식별자", "일자", "언론사", "기고자", "제목", "본문", "URL"],
                          ["1", "20240102", "한국경제", "x", "에브리봇, 로봇 신제품", "본문 내용", "https://a/1"],
                          ["2", "20240103", "매일경제", "y", "기타 기사", "", ""]])
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "a.xlsx"
            p.write_bytes(data)
            items = bigkinds.load(p)
        self.assertEqual(len(items), 2)
        self.assertEqual(items[0]["published"], "20240102")
        self.assertFalse(items[0]["has_time"])
        self.assertEqual(items[0]["press"], "한국경제")
        self.assertTrue(items[1]["url"].startswith("bigkinds:"))

    def test_naver_item(self):
        it = naver.to_item({"title": "<b>로봇</b> 정책 &quot;확대&quot;", "originallink": "https://www.hankyung.com/a",
                            "link": "https://n.news.naver.com/x", "description": "d", "pubDate": "Mon, 05 Jan 2026 08:31:00 +0900"})
        self.assertEqual(it["title"], '로봇 정책 "확대"')
        self.assertEqual(it["press"], "한국경제")
        self.assertEqual(it["published"], "202601050831")
        self.assertEqual(naver.press_of("https://biz.chosun.com/x"), "조선비즈")

    def test_kis_paging(self):
        """일봉은 100개씩 날짜를 되감고, 분봉은 120개씩 시각을 되감는다."""
        from datetime import datetime, timedelta
        days = [(datetime(2026, 1, 1) + timedelta(days=i)).strftime("%Y%m%d") for i in range(250)]
        calls = []

        def fake_get(self, path, tr_id, params):
            calls.append(params)
            if tr_id == "FHKST03010100":
                rows = [d for d in days if params["FID_INPUT_DATE_1"] <= d <= params["FID_INPUT_DATE_2"]][-100:]
                return {"output2": [{"stck_bsop_date": d, "stck_clpr": "1", "acml_tr_pbmn": "5"} for d in reversed(rows)]}
            hour = params["FID_INPUT_HOUR_1"][:4]
            mins = []
            t = datetime(2026, 1, 2, 9, 0)
            while t.strftime("%H%M") <= "1530":
                mins.append(t.strftime("%H%M"))
                t += timedelta(minutes=1)
            rows = [m for m in mins if m <= hour][-120:]
            return {"output2": [{"stck_bsop_date": "20260102", "stck_cntg_hour": m + "00", "stck_hgpr": "1"} for m in reversed(rows)]}

        with mock.patch.object(kis_mod.Kis, "__init__", lambda self: None), mock.patch.object(kis_mod.Kis, "_get", fake_get):
            k = kis_mod.Kis()
            d = k.daily("005930", days[0], days[-1])
            self.assertEqual([r["date"] for r in d], days)
            self.assertEqual(len([c for c in calls if "FID_PERIOD_DIV_CODE" in c]), 3)
            m = k.minutes("005930", "20260102")
            self.assertEqual(len(m), 391)
            self.assertEqual(m[0]["ts"], "202601020900")
            self.assertEqual(m[-1]["ts"], "202601021530")


class EndToEndTests(unittest.TestCase):
    """가짜 데이터로 DB → 이벤트 → 보고서까지."""

    def test_report(self):
        with tempfile.TemporaryDirectory() as d:
            conn = connect(Path(d) / "t.db")
            conn.execute("INSERT INTO stocks VALUES ('000001','대장','c1'),('000002','수혜','c2')")
            conn.execute("INSERT INTO themes VALUES ('로봇','000001'),('로봇','000002')")
            conn.execute("INSERT INTO theme_keywords VALUES ('로봇','로봇')")
            dates = ["20260105", "20260106", "20260107", "20260108", "20260109", "20260112", "20260113", "20260114"]
            lead = [100, 100, 112, 115, 113, 112, 111, 110]
            foll = [50, 50, 51, 54, 53, 52, 52, 52]
            upsert_daily(conn, "000001", [bar(dt, c, value=9e9, high=c * 1.01) for dt, c in zip(dates, lead)])
            upsert_daily(conn, "000002", [bar(dt, c, value=1e9, high=c * 1.06 if dt == "20260108" else c) for dt, c in zip(dates, foll)])
            upsert_minutes(conn, "000001", [{"ts": "20260107" + t, "open": 100, "high": h, "low": 100, "close": h, "volume": 1}
                                            for t, h in [("0900", 101), ("0901", 102), ("0945", 105.2), ("0946", 108)]])
            insert_news(conn, {"url": "u1", "source": "naver", "press": "연합뉴스", "title": "정부, 로봇 산업 지원 확대",
                               "summary": "", "published": "202601070915", "has_time": True}, ["theme:로봇", "code:000001", "code:000002"])
            insert_news(conn, {"url": "u2", "source": "naver", "press": "뉴스1", "title": "[특징주] 대장 급등",
                               "summary": "", "published": "202601071000", "has_time": True}, ["code:000001"])
            conn.execute("INSERT INTO disclosures VALUES ('r1','c1','000001','단일판매ㆍ공급계약체결','대장','', '20260107', '공시·계약')")
            conn.commit()
            collect.label_unlabeled(conn)
            collect.build_events(conn, 5.0, 5)
            e = conn.execute("SELECT * FROM events").fetchone()
            self.assertEqual((e["date"], e["code"], e["first_cross"]), ("20260107", "000001", "202601070945"))
            path = report.build(conn, Path(d) / "report", 5.0, 0.3)
            text = path.read_text(encoding="utf-8")
            self.assertIn("원인 후보", text)
            q2 = (Path(d) / "report" / "q2_lag.csv").read_text(encoding="utf-8-sig")
            self.assertIn("intraday_news", q2)
            self.assertIn(",30", q2)  # 09:15 뉴스 → 09:45 도달 = 30분
            q1 = (Path(d) / "report" / "q1_events.csv").read_text(encoding="utf-8-sig")
            # 첫 원인 후보: 시각을 아는 09:15 정책 뉴스 (시각 모르는 당일 공시는 그날 맨 끝으로 본다)
            self.assertIn("202601070915,정책·정부,연합뉴스", q1)
            self.assertIn("그중 공시가 있었던 이벤트: 1", text)
            q3 = (Path(d) / "report" / "q3_followers.csv").read_text(encoding="utf-8-sig")
            self.assertIn("수혜", q3)
            self.assertIn("True", q3)  # 같은 기사에 함께 나옴
            conn.close()


if __name__ == "__main__":
    unittest.main()
