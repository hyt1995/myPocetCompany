"""하루봉 과거 시험 실행 (python3 -m stocklab dailybt [규칙표.json ...]).

- 데이터: stocklab DB 의 일봉 (daily 표, 지금 들어 있는 종목 전부). 상장 폐지 종목은 없음 → 보고서에 '빠짐' 표시.
- 운 보정: 지금까지 시험한 서로 다른 규칙표 수를 data/report/dailybt_tests.json 에 쌓아 기준을 높인다 (같은 규칙표를 다시 돌리면 안 늘어남).
- 결과: data/report/dailybt.md (사람용) · dailybt_summary.json (숫자만) · dailybt_trades.csv
  · dailybt_signals.json (마지막 날 종가 기준 '내일 시가에 살 후보', 규칙표별 — 모의 스윙 직원 준비, 12/31).
"""
from __future__ import annotations

import csv
import datetime
import hashlib
import json
import sqlite3
from pathlib import Path

from . import dailybt as bt
from .collect import log

SPEC_DIR = Path(__file__).resolve().parent / "specs" / "daily"


class Bar:
    """일봉 하나. 전 종목 5년이면 수백만 개라 dict 대신 slots (메모리 약 절반). b["close"]·b.get("value") 그대로 된다."""
    __slots__ = ("date", "open", "high", "low", "close", "value")

    def __init__(self, date, o, h, l, c, v):
        self.date, self.open, self.high, self.low, self.close, self.value = date, o, h, l, c, v

    def __getitem__(self, k):
        return getattr(self, k)

    def get(self, k, default=None):
        return getattr(self, k, default)


def data_source(conn: sqlite3.Connection) -> str:
    """전 종목 표(market_daily, 토스)가 있으면 그것, 없으면 테마 종목 표(daily, 한국투자증권)."""
    return "market_daily" if conn.execute("SELECT 1 FROM market_daily LIMIT 1").fetchone() else "daily"


def load_series(conn: sqlite3.Connection, min_days: int = 260, table: str = None) -> dict:
    table = table or data_source(conn)
    assert table in ("daily", "market_daily")
    out, dates = {}, {}
    for r in conn.execute("SELECT code, date, open, high, low, close, value FROM %s ORDER BY code, date" % table):
        if not r["open"] or not r["close"]:
            continue
        d = dates.setdefault(r["date"], r["date"])
        out.setdefault(r["code"], []).append(Bar(d, r["open"], r["high"] or r["open"], r["low"] or r["open"], r["close"], r["value"] or 0))
    return {c: b for c, b in out.items() if len(b) >= min_days}


def load_events(conn: sqlite3.Connection) -> dict:
    """market_events → {종목코드: [(YYYYMMDD, 공시 이름)] 날짜 순} ('공시 다음 날' 규칙표용, 2027-01-02)."""
    out = {}
    for r in conn.execute("SELECT code, rcept_dt, report_nm FROM market_events WHERE rcept_dt IS NOT NULL ORDER BY code, rcept_dt"):
        out.setdefault(r["code"], []).append((r["rcept_dt"], r["report_nm"] or ""))
    return out


NO_EVENTS_WHY = "DART 공시 이력이 없어요 — stocklab/.env 에 DART_API_KEY 가 있어야 marketevents 가 받아요 (키 넣으면 다음 자동 실행부터)"


def spec_key(spec: dict) -> str:
    body = {k: v for k, v in spec.items() if k not in ("name", "source", "kind")}
    return hashlib.sha1(json.dumps(body, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()[:12]


def count_tests(out_dir: Path, specs: list) -> int:
    f = out_dir / "dailybt_tests.json"
    seen = {}
    if f.exists():
        try:
            seen = json.loads(f.read_text(encoding="utf-8"))
        except ValueError:
            seen = {}
    for s in specs:
        seen.setdefault(spec_key(s), {"id": s["id"], "first": datetime.date.today().isoformat()})
    f.write_text(json.dumps(seen, ensure_ascii=False, indent=1), encoding="utf-8")
    return len(seen)


def load_specs(paths: list) -> list:
    files = [Path(p) for p in paths] if paths else sorted(SPEC_DIR.glob("*.json"))
    return [bt.check_spec(json.loads(f.read_text(encoding="utf-8"))) for f in files]


def build(conn: sqlite3.Connection, out_dir: Path, paths: list = None) -> dict:
    out_dir.mkdir(parents=True, exist_ok=True)
    specs = load_specs(paths or [])
    table = data_source(conn)
    series = load_series(conn, table=table)
    if not series:
        log("하루봉 과거 시험: 일봉이 없어요. 전 종목 일봉을 먼저 받으세요: python3 -m stocklab marketdaily (토스증권 키, 처음 한 번 30분~1시간)")
        return {}
    log("하루봉 과거 시험: %s 종목 %d개 (%s)" % ("전 종목(토스)" if table == "market_daily" else "테마 종목", len(series), table))
    n_tests = count_tests(out_dir, specs)
    names = {r["code"]: r["name"] for r in conn.execute("SELECT code, name FROM stocks")}
    names.update({r["code"]: r["name"] for r in conn.execute("SELECT code, name FROM market_stocks")})
    events = load_events(conn) if any(bt.uses_events(sp) for sp in specs) else {}
    if events:
        allv = [d for v in events.values() for d, _ in v]
        log("공시 이력: %d종목 %d개 (%s~%s)" % (len(events), len(allv), min(allv), max(allv)))
    results, rows, signals = {}, [], {}
    for spec in specs:
        res = bt.run(spec, series, events=events)
        s = bt.summarize(res, series, n_tests=n_tests, survivorship_free=False)
        if bt.uses_events(spec) and not events:
            s["verdict"] = {"verdict": "자료 없음", "why": NO_EVENTS_WHY}
        results[spec["id"]] = {"name": spec["name"], "kind": spec.get("kind"), "source": spec.get("source"), **{k: (round(v, 3) if isinstance(v, float) else v) for k, v in s.items()}}
        sig = bt.latest_signals(spec, series, events=events)
        for t in sig["top"]:
            t["name"] = names.get(t["code"], t["code"])
        signals[spec["id"]] = {"name": spec["name"], "verdict": s["verdict"]["verdict"], "exit": spec["exit"], **sig}
        for t in res["trades"]:
            rows.append({"spec": spec["id"], "name": names.get(t["code"], t["code"]), **{k: (round(v, 2) if isinstance(v, float) else v) for k, v in t.items()}})
        log("하루봉 과거 시험 %s: 거래 %d번 → %s" % (spec["id"], s["n"], s["verdict"]["verdict"]))
    with (out_dir / "dailybt_trades.csv").open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0].keys()) if rows else ["spec"])
        w.writeheader()
        w.writerows(rows)
    days = sorted({b["date"] for bars in series.values() for b in bars})
    doc = {"made_at": datetime.datetime.now().strftime("%Y-%m-%d %H:%M"), "stocks": len(series), "from": days[0], "to": days[-1],
           "source": table, "cost": bt.COST, "n_tests": n_tests, "survivorship_free": False, "results": results}
    (out_dir / "dailybt_summary.json").write_text(json.dumps(doc, ensure_ascii=False, indent=1), encoding="utf-8")
    sig_doc = {"made_at": doc["made_at"], "date": days[-1], "source": table,
               "note": "date 종가 기준 신호 → 다음 거래일 시가에 산다 (과거 시험과 같은 규칙). 통과한 규칙표만 모의 직원이 쓴다.", "specs": signals}
    (out_dir / "dailybt_signals.json").write_text(json.dumps(sig_doc, ensure_ascii=False, indent=1), encoding="utf-8")
    p = lambda x: "-" if x is None else "%+.2f%%" % x  # noqa: E731
    L = ["# 주식 하루봉 과거 시험", "",
         "- %s · 종목 %d개 · %s~%s · 비용 %.2f%% · 지금까지 시험한 규칙표 %d개 (운 보정 t 기준 %.2f)" % (doc["made_at"], doc["stocks"], doc["from"], doc["to"], bt.COST, n_tests, bt.t_needed(n_tests)),
         "- 자료: %s" % ("코스피·코스닥 보통주 전부 (토스증권 수정주가 일봉, 거래대금은 토스가 안 주면 종가×거래량 근사)" if table == "market_daily" else "stocklab 테마 종목만 (한국투자증권 일봉) — 시장 전체가 아니에요"),
         "- ⚠ 상장 폐지 종목 빠짐 (지금 있는 종목만) → 결과가 실제보다 좋게 나올 수 있어요.",
         "- 신호는 그날 종가까지, 산 값은 다음 날 시가. 판정 (코인팀과 같은 기준): 거래 100번+ · 평균·앞·뒤 절반 > 0 · 대조군보다 나음 · 그냥 보유보다 돈이 더 불어남 · 운 보정 t.",
         "- 돈 배수 = 동시 보유 칸마다 같은 돈, 거래 순서대로 불림 (칸이 늘 차 있다고 본 근사 → 실제보다 클 수 있음).", "",
         "| 규칙표 | 거래 | 승률 | 비용 뺀 평균 | 앞 | 뒤 | 대조군 | 하락장 (거래·평균) | 보유일 | 돈 배수 vs 그냥 보유 | t / 기준 | 판정 |",
         "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |"]
    for sid, r in results.items():
        L.append("| %s | %d | %s | %s | %s | %s | %s | %d · %s | %s | %s | %s / %.2f | **%s** — %s |" % (
            r["name"], r["n"], "-" if r["win_pct"] is None else "%.0f%%" % r["win_pct"], p(r["net_mean"]), p(r["first_half"]), p(r["second_half"]),
            p(r["control_mean"]), r["bear_n"], p(r["bear_mean"]), "-" if r["hold_days"] is None else "%.1f일" % r["hold_days"],
            "-" if r.get("money_x") is None else "%.2f배 vs %s" % (r["money_x"], "-" if r.get("hold_x") is None else "%.2f배" % r["hold_x"]),
            "-" if r["t"] is None else "%.2f" % r["t"], r["t_needed"], r["verdict"]["verdict"], r["verdict"]["why"]))
    L += ["", "## 출처"] + ["- **%s**: %s" % (r["name"], r.get("source") or "-") for r in results.values()]
    (out_dir / "dailybt.md").write_text("\n".join(L) + "\n", encoding="utf-8")
    return doc
